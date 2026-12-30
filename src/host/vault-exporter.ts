import { createHash, randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { parse, stringify } from 'yaml'
import { noteMetadata, noteFileName, PublishedFields, reserved, sanitizeSegment, wikiLink } from '../shared/note.js'
import type { RequestFor, VaultConflict } from '../shared/rpc-contract.js'
import { preorder } from '../shared/tree.js'
import { buildCanvas } from './canvas-builder.js'
import type { LearningMapDraft, LearningNode, LearningTree } from '../shared/types.js'
import { LearnBranchError } from './error.js'
import { type FileTransaction, hasFile, invalidPath, readBytes } from './files.js'
export { assertInsideRoot } from './files.js'

export { sanitizeSegment } from '../shared/note.js'

const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
const marker = '<!-- learnbranch:body -->'

function segment(raw: string) {
  const value = raw.normalize('NFKC').trim()
  if (!value || /[/\\\0]|\.\.|^[a-z]:/i.test(value) || value === '.') invalidPath()
  return value
}

function filename(input: string) {
  return noteFileName(segment(input))
}

export function suggestedName(tree: LearningTree, node: LearningNode) {
  if (node.confirmedNote) return node.confirmedNote.fileName
  const order = Object.keys(tree.nodes).indexOf(node.id) + 1
  return filename(`${String(order).padStart(2, '0')}-${sanitizeSegment(node.shortTitle, 'note')}`)
}

function splitNote(raw: Buffer) {
  const text = raw.toString('utf8')
  // Strip only our own envelope. The reviewed body can have frontmatter of its own.
  const header = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text)
  if (!header || !/^learnbranch_schema: 2$/m.test(header[0])) return { markdown: text }
  const content = text.slice(header[0].length)
  const markdown = content.startsWith(marker) ? content.slice(marker.length).replace(/^\r?\n/, '') : content
  return { markdown, header: header[0], fields: header[1] }
}

function frontmatter(fields: object) {
  return '---\n' + stringify(fields, { lineWidth: 0 }) + '---\n'
}

function plain(label: string) {
  return label.replace(/[[\]\r\n]/g, ' ')
}

export function versionStamp() {
  return new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8)
}

function report(tree: LearningTree, draft: LearningMapDraft, available: Set<string>) {
  function source(id: string) {
    const node = tree.nodes[id]!
    if (available.has(id)) return wikiLink(node, '../nodes/')
    return plain(node.shortTitle) + (node.confirmedNote ? '（定稿缓存）' : '（未审校 / 探索中）')
  }
  return [
    frontmatter({ learnbranch_schema: 2, tree_id: tree.id, title: tree.title, updated_at: tree.updatedAt }),
    '# ' + tree.title, '', '## 整体摘要', '', draft.summary, '', '## 推荐复习顺序', '',
    ...draft.reviewOrder.map((item, i) => `${i + 1}. ${source(item.nodeId)} — ${item.reason}`),
    '', '## 核心洞察', '',
    ...draft.keyInsights.flatMap(item => [
      '### ' + item.title, '', item.detail, '', '来源：' + item.sourceNodeIds.map(source).join('、'), '',
    ]),
    '## 未解问题', '',
    ...draft.openQuestions.map(item => '- ' + item.question + ' ' + item.relatedNodeIds.map(source).join('、')),
    '',
  ].join('\n')
}

function overview(tree: LearningTree, available: Set<string>) {
  const { title, id, description, updatedAt, status } = tree
  const lines = [
    frontmatter({ learnbranch_schema: 2, tree_id: id, title, status, updated_at: updatedAt }),
    '# ' + title, '', description ?? '', '',
  ]
  if (tree.latestSummaryFile) lines.push(`最新整理：[[${tree.latestSummaryFile.slice(0, -3)}]]`, '')
  if (tree.latestCanvasFile) lines.push('分支图谱：[[map.canvas]]', '')
  for (const { node, depth } of preorder(tree)) {
    const label = available.has(node.id) ? wikiLink(node, 'nodes/') : plain(node.shortTitle)
    lines.push(`${'  '.repeat(depth)}- ${label} · #${node.reviewStatus} #${node.learningStatus}`)
  }
  return lines.join('\n') + '\n'
}

function describeConflict(fileName: string, expectedSha256: string, data: Buffer, reference?: string): VaultConflict {
  const { markdown, header } = splitNote(data)
  // Treat a changed header strictly as text. A body-only view hides edits
  // made in Obsidian's property editor, including tags and aliases.
  const disk = header?.replace(/\r\n/g, '\n')
  return {
    fileName, relativePath: 'nodes/' + fileName, expectedSha256, actualSha256: sha(data), diskMarkdown: markdown,
    ...(disk && disk !== reference && { properties: { disk, node: reference ?? '' } }),
  }
}

function conflict(fileName: string, expectedSha256: string, data: Buffer, options?: { reference?: string; changedAgain?: boolean }): never {
  const details = describeConflict(fileName, expectedSha256, data, options?.reference)
  if (options?.changedAgain) details.changedAgain = true
  throw new LearnBranchError('learnbranch/vault-conflict', '磁盘笔记已存在或已被修改。', details)
}

const key = (value: string) => value.normalize('NFC').toLowerCase()

export class VaultExporter {
  private readonly root: string
  private readonly folder: string

  constructor(vaultPath: string, private readonly tree: LearningTree) {
    if (!vaultPath.trim()) throw new LearnBranchError('learnbranch/vault-not-configured', '请先设置知识库目录。')
    this.root = resolve(vaultPath)
    const folder = segment(tree.vaultFolderName)
    this.folder = join(this.root, reserved.test(folder) ? '_' + folder : folder)
  }

  private path(name: string) {
    return join(this.folder, 'nodes', segment(name))
  }

  private nodeHeader(node: LearningNode) {
    const prior = node.confirmedNote
    return prior && frontmatter(noteMetadata(this.tree, node, prior.revision, prior.confirmedAt))
  }

  private matchesPrevious(node: LearningNode, raw: Buffer, markdown: string) {
    const header = this.nodeHeader(node)
    return !!header && raw.toString('utf8') === header + marker + '\n' + markdown
  }

  async read(node: LearningNode) {
    if (!node.confirmedNote) return
    const raw = await readBytes(this.root, this.path(node.confirmedNote.fileName))
    if (raw) {
      const modified = sha(raw) !== node.confirmedNote.contentSha256
      // Compare to the verified published header, even after changes to
      // the title or mastery in chat. Never parse a modified external file.
      if (modified) {
        const { fileName, contentSha256 } = node.confirmedNote
        const externalConflict = describeConflict(fileName, contentSha256, raw, this.nodeHeader(node))
        return { markdown: externalConflict.diskMarkdown, modified, externalConflict }
      }
      const { markdown, fields } = splitNote(raw)
      const publishedFields = fields ? PublishedFields.safeParse(parse(fields)).data : undefined
      return { markdown, modified, publishedFields }
    }
  }

  async publish(tx: FileTransaction, input: RequestFor<'note/confirm'>, lastSyncedTurn: number, autoCanvas: boolean, hasNewTurns = false) {
    const tree = this.tree
    const node = tree.nodes[input.nodeId]!
    const { markdown, conflictResolution: resolution } = input
    const prior = node.confirmedNote
    const requested = input.fileName === undefined ? suggestedName(tree, node) : filename(input.fileName)
    const oldPath = prior && this.path(prior.fileName)
    const old = oldPath ? await readBytes(this.root, oldPath) : null
    const changed = !!(prior && old && sha(old) !== prior.contentSha256)

    // A second node's filename stays reserved even if its file was removed externally.
    const taken = new Set(Object.values(tree.nodes).flatMap(other =>
      other.id !== node.id && other.confirmedNote ? [key(other.confirmedNote.fileName)] : []))
    let name = requested
    let target = await readBytes(this.root, this.path(name))
    if (resolution === 'save-as') {
      for (let i = 2; target || taken.has(key(name)) || (prior && key(name) === key(prior.fileName)); i++) {
        const suffix = '-' + i
        name = Array.from(requested.slice(0, -3)).slice(0, 60 - suffix.length).join('') + suffix + '.md'
        target = await readBytes(this.root, this.path(name))
      }
    }
    // On a case-insensitive volume two spellings can resolve to one file.
    // Never remove the new version as part of a case-only rename.
    if (prior && oldPath && old && target && name !== prior.fileName && key(name) === key(prior.fileName)) {
      const [a, b] = await Promise.all([stat(oldPath), stat(this.path(name))])
      if (a.dev === b.dev && a.ino === b.ino) name = prior.fileName
    }
    const sameName = name === prior?.fileName
    if (taken.has(key(name))) {
      if (target && !resolution) conflict(name, '', target)
      throw new LearnBranchError('learnbranch/conflict', '该文件名已由另一个学习节点使用，请另存为新文件。')
    }
    if (!sameName && target && !resolution) conflict(name, '', target)
    if (prior && old && changed && !resolution) conflict(prior.fileName, prior.contentSha256, old, { reference: this.nodeHeader(node) })
    // The user's overwrite decision applies to one exact file revision. The
    // transaction below also rechecks these bytes immediately before writing.
    if (resolution === 'overwrite') {
      const reviewed = input.overwriteTarget
      const current = sameName ? old : target
      if (current && (reviewed?.fileName !== name || reviewed.actualSha256 !== sha(current))) {
        conflict(name, sameName ? prior!.contentSha256 : '', current, {
          reference: sameName ? this.nodeHeader(node) : undefined, changedAgain: true,
        })
      }
      if (!current && (reviewed || changed)) {
        throw new LearnBranchError('learnbranch/conflict', '目标路径已变更或文件已移除。未执行覆盖，请重新核对或另存。')
      }
    }
    const edited = { ...node, learningStatus: input.learningStatus ?? node.learningStatus }
    // Check disk ownership and conflicts before deciding the write is redundant.
    if (sameName && !changed && old && this.matchesPrevious(edited, old, markdown)) {
      return { tree, fileName: name, relativePath: 'nodes/' + name, unchanged: true as const }
    }
    const index = await this.ownedIndex()
    const updatedAt = new Date().toISOString()
    const revision = (prior?.revision ?? 0) + 1
    const content = frontmatter(noteMetadata(tree, edited, revision, updatedAt)) + marker + '\n' + markdown
    const confirmed: LearningNode = {
      ...edited, updatedAt, reviewStatus: hasNewTurns ? 'outdated' : 'confirmed',
      confirmedNote: { revision, fileName: name, confirmedAt: updatedAt, contentSha256: sha(content), lastSyncedTurn },
    }
    const updated = { ...tree, updatedAt, nodes: { ...tree.nodes, [node.id]: confirmed } }
    await tx.change(this.root, this.path(name), content, sameName ? old : target)
    const refreshed = await this.refresh(tx, updated, index, autoCanvas)
    return {
      tree: refreshed.tree, fileName: name, relativePath: 'nodes/' + name, unchanged: false as const,
      // Save-as never consumes the original. Nor does overwriting a new target
      // authorize removing an externally modified old file during a rename.
      finish: async () => {
        if (oldPath && old && !sameName && !changed && resolution !== 'save-as') {
          await tx.change(this.root, oldPath, null, old)
        }
      },
    }
  }

  async preflightOrganization() {
    // This is only a preflight. Recheck ownership at commit after the model returns.
    await this.ownedIndex()
  }

  private async ownedIndex() {
    const indexPath = join(this.folder, 'index.md')
    const index = await readBytes(this.root, indexPath)
    if (index) {
      const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(index.toString('utf8'))
      let owner: unknown
      try { owner = header && parse(header[1]!) } catch { /* Refuse an unrecognized index. */ }
      if (!owner || typeof owner !== 'object' || !('tree_id' in owner) || owner.tree_id !== this.tree.id
        || 'node_id' in owner || !('learnbranch_schema' in owner) || owner.learnbranch_schema !== 2) {
        throw new LearnBranchError('learnbranch/conflict', '目录中已有其他索引，请更换学习树目录。')
      }
    }
    return index
  }

  private async available(tree: LearningTree) {
    const available = new Set<string>()
    for (const node of Object.values(tree.nodes)) {
      if (!node.confirmedNote) continue
      try {
        if (await hasFile(this.root, this.path(node.confirmedNote.fileName))) available.add(node.id)
      } catch (error) {
        // Unreadable references must not produce links. All write targets and
        // files being removed still go through strict checks independently.
        if (error instanceof LearnBranchError && error.code === 'learnbranch/invalid-path') continue
        if (error && typeof error === 'object' && 'code' in error && error.code === 'EACCES') continue
        throw error
      }
    }
    return available
  }

  private async refresh(
    tx: FileTransaction, tree: LearningTree, index: Buffer | null, canvas: boolean, existing?: Set<string>,
  ) {
    const available = existing ?? await this.available(tree)
    const summary = tree.latestSummaryFile
    const latest = summary?.match(/^summaries\/([^/\\]+\.md)$/)?.[1]
    const summaryFile = latest && await hasFile(this.root, join(this.folder, 'summaries', segment(latest)))
      ? summary : undefined
    const file = join(this.folder, 'map.canvas')
    const result = canvas ? buildCanvas({ ...tree, vaultFolderName: basename(this.folder) }, available, summaryFile) : undefined
    const previous = result ? await readBytes(this.root, file) : null
    if (result) {
      if (previous && (!index || tree.latestCanvasFile !== 'map.canvas')) {
        throw new LearnBranchError('learnbranch/conflict', '目录中已有其他 map.canvas 文件。')
      }
      tree = { ...tree, latestCanvasFile: 'map.canvas' }
    }
    const linkedCanvas = tree.latestCanvasFile === 'map.canvas' && (canvas || await hasFile(this.root, file))
      ? 'map.canvas' : undefined
    await tx.change(this.root, join(this.folder, 'index.md'), overview({
      ...tree, latestSummaryFile: summaryFile, latestCanvasFile: linkedCanvas,
    }, available), index)
    if (result) await tx.change(this.root, file, JSON.stringify(result, null, 2) + '\n', previous)
    return { tree, nodeCount: result?.nodes.length ?? 0, edgeCount: result?.edges.length ?? 0 }
  }

  async canvas(tx: FileTransaction) {
    const tree = { ...this.tree, updatedAt: new Date().toISOString() }
    return { ...await this.refresh(tx, tree, await this.ownedIndex(), true), relativePath: 'map.canvas' }
  }

  async summary(tx: FileTransaction, draft: LearningMapDraft, autoCanvas: boolean) {
    const index = await this.ownedIndex()
    const relativePath = 'summaries/summary-' + versionStamp() + '.md'
    const tree: LearningTree = {
      ...this.tree, status: this.tree.status === 'active' ? 'organized' : this.tree.status,
      updatedAt: new Date().toISOString(), latestSummaryFile: relativePath,
    }
    const available = await this.available(tree)
    await tx.change(this.root, join(this.folder, relativePath), report(tree, draft, available), null)
    const confirmed = Object.values(tree.nodes).some(node => node.confirmedNote)
    const updated = await this.refresh(tx, tree, index, autoCanvas && confirmed, available)
    return { tree: updated.tree, relativePath, draft }
  }

  async subtree(tx: FileTransaction, node: LearningNode, body: string, requested?: string) {
    await this.ownedIndex()
    const name = requested ? filename(requested) : sanitizeSegment(node.shortTitle, 'node') + '-branch.md'
    const relativePath = 'branches/' + name
    const path = join(this.folder, relativePath)
    const existing = await readBytes(this.root, path)
    if (existing) {
      throw new LearnBranchError('learnbranch/vault-conflict', '同名分支文件已存在，请更换文件名。', { relativePath })
    }
    const header = frontmatter({
      learnbranch_schema: 2, tree_id: this.tree.id, node_id: node.id, title: node.shortTitle,
      exported_at: new Date().toISOString(),
    })
    await tx.change(this.root, path, header + '\n# ' + plain(node.shortTitle) + '\n\n' + body, null)
    return { fileName: name, relativePath }
  }

  async trash(tx: FileTransaction, tree: LearningTree, removed: LearningNode[]) {
    const index = await this.ownedIndex()
    let trashPath: string | undefined
    for (const node of removed) {
      if (!node.confirmedNote) continue
      const name = segment(node.confirmedNote.fileName)
      const path = this.path(name)
      const bytes = await readBytes(this.root, path)
      if (!bytes) continue
      if (!index && sha(bytes) !== node.confirmedNote.contentSha256) {
        conflict(name, node.confirmedNote.contentSha256, bytes)
      }
      if (!trashPath) {
        trashPath = '.trash/' + versionStamp() + '-' + sanitizeSegment(removed[0]!.id, 'node')
        await tx.createDirectory(this.root, join(this.folder, trashPath, 'nodes'))
      }
      await tx.move(this.root, path, join(this.folder, trashPath, 'nodes', name), bytes)
    }
    // Deletions must not leave dangling canvas links, even if automatic
    // generation was disabled after a map had already been published.
    if (index || trashPath || tree.latestCanvasFile) {
      await this.refresh(tx, tree, index, tree.latestCanvasFile === 'map.canvas')
    }
    return trashPath
  }
}
