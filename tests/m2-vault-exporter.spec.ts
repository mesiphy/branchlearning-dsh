import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { parse } from 'yaml'
import { sanitizeSegment, assertInsideRoot } from '../src/host/vault-exporter.js'
import { notes } from './note-fixture.js'
import { temporary } from './fixtures.js'

const hash = (text: string) => createHash('sha256').update(text).digest('hex')

it('lists sorted visible directories only and validates path boundaries', async () => {
  const { call, vault } = await notes(false)
  for (const name of ['b', '.hidden', 'a']) await mkdir(join(vault, name))
  await writeFile(join(vault, 'file'), 'not a folder')
  const result = await call('fs/browseDirs', { path: vault })
  expect(result.directories.map(d => d.name)).toEqual(['a', 'b'])
  expect(result.parentPath).toBe(join(vault, '..'))
  for (const path of ['a\0b', join(vault, 'missing'), join(vault, 'file')]) {
    await expect(call('fs/browseDirs', { path })).rejects.toThrow('learnbranch/invalid-path')
  }
  await expect(assertInsideRoot(vault, vault + '-other/note.md')).rejects.toThrow('路径')
  expect(sanitizeSegment('CON', 'fallback')).not.toBe('CON')
  expect(sanitizeSegment('../a\\b..:*\0', 'fallback')).not.toMatch(/\.\.|[:*/\\\0]/)
})

it('writes standard YAML, hashes the complete file, links only real notes, and renames safely', async () => {
  const { call, vault, ids, branch, tree, dataDir } = await notes()
  const input = { ...ids, fileName: 'Origin', markdown: '# Hello\n\nContent', learningStatus: 'understood' as const }
  await call('note/saveDraft', { ...ids, markdown: input.markdown })
  const { node } = await branch()
  const root = await call('note/confirm', input)
  expect(root.relativePath).toBe('nodes/Origin.md')
  const folder = join(vault, tree.vaultFolderName)
  const first = join(folder, root.relativePath)
  const raw = await readFile(first, 'utf8')
  expect(parse(raw.split('---\n')[1]!)).toMatchObject({
    learnbranch_schema: 2, tree_id: ids.treeId, node_id: ids.nodeId, review_revision: 1,
    question_type: 'root', learning_status: 'understood', title: 'Study',
  })
  expect(root.node.confirmedNote).toMatchObject({ contentSha256: hash(raw), lastSyncedTurn: 1 })
  expect(await readFile(join(dataDir, 'trees', tree.id, 'confirmed', ids.nodeId + '.md'), 'utf8')).toBe(input.markdown)
  expect(await call('note/getDraft', ids)).toMatchObject({ source: 'confirmed', externalModified: false, markdown: input.markdown })
  const index = () => readFile(join(folder, 'index.md'), 'utf8')
  expect(await index()).toContain('  - Child')
  expect(await index()).not.toContain('|Child]]')
  const renamed = await call('note/confirm', { ...input, fileName: 'Renamed.md' })
  expect(renamed.node.confirmedNote?.revision).toBe(2)
  await expect(readFile(first)).rejects.toMatchObject({ code: 'ENOENT' })
  const child = await call('note/confirm', { ...ids, nodeId: node.id, fileName: 'Child.md', markdown: 'Child answer' })
  expect(child.node.confirmedNote?.lastSyncedTurn).toBe(1)
  expect(parse((await readFile(join(folder, child.relativePath), 'utf8')).split('---\n')[1]!).parent).toBe('[[Renamed|Study]]')
  expect(await index()).toContain('[[nodes/Renamed|Study]]')
  expect(await index()).toContain('  - [[nodes/Child|Child]]')
})

it('protects both paths on conflict, permits explicit overwrite, and preserves originals on save-as', async () => {
  const { call, ids, rpc, vault } = await notes()
  const input = { ...ids, markdown: 'First', fileName: 'A.md' }
  const { node } = await call('note/confirm', input)
  const dir = join(vault, 'Study', 'nodes')
  const old = join(dir, 'A.md')
  const changed = (await readFile(old, 'utf8')).replace('First', 'Disk')
  await writeFile(old, changed)
  expect((await call('note/getDraft', ids)).externalModified).toBe(true)
  expect((await call('note/readExternal', ids)).markdown).toBe('Disk')
  expect(await rpc.call('/learnbranch', 'note/confirm', input)).toEqual({ ok: false, error: {
    code: 'learnbranch/vault-conflict', message: expect.any(String), details: {
      fileName: 'A.md', relativePath: 'nodes/A.md', diskMarkdown: 'Disk',
      expectedSha256: node.confirmedNote!.contentSha256, actualSha256: hash(changed),
    },
  } })
  await expect(call('note/confirm', { ...input, fileName: 'B.md' })).rejects.toThrow('vault-conflict')
  await call('note/confirm', { ...input, markdown: 'Disk + edits', conflictResolution: 'overwrite',
    overwriteTarget: { fileName: 'A.md', actualSha256: hash(changed) } })
  expect(await readFile(old, 'utf8')).toContain('Disk + edits')
  const occupied = join(dir, 'B.md')
  await writeFile(occupied, 'mine')
  expect(await rpc.call('/learnbranch', 'note/confirm', { ...input, fileName: 'B.md' })).toMatchObject({
    ok: false, error: { details: { diskMarkdown: 'mine', expectedSha256: '' } },
  })
  await writeFile(old, 'outside edit')
  await writeFile(join(dir, 'B-2.md'), 'reserved')
  const result = await call('note/confirm', { ...input, fileName: 'B.md', conflictResolution: 'save-as' })
  expect(result.fileName).toBe('B-3.md')
  expect(await readFile(old, 'utf8')).toBe('outside edit')
  expect(await readFile(occupied, 'utf8')).toBe('mine')
  expect(await readFile(join(dir, 'B-2.md'), 'utf8')).toBe('reserved')
})

it('rejects traversal and existing or dangling symlinks for files, folders, and the index', async () => {
  const { call, ids, vault } = await notes()
  const outside = await temporary()
  const input = { ...ids, markdown: 'content', conflictResolution: 'overwrite' as const }
  for (const fileName of ['../evil.md', '/tmp/evil.md', 'C:\\evil.md', 'a/b', 'a\0b', '．．／evil']) {
    await expect(call('note/confirm', { ...input, fileName })).rejects.toThrow('invalid-path')
  }
  const folder = join(vault, 'Study')
  const nodes = join(folder, 'nodes')
  for (const path of [folder, nodes, join(nodes, 'evil.md'), join(folder, 'index.md')]) {
    await mkdir(join(path, '..'), { recursive: true })
    await symlink(path.endsWith('.md') ? join(outside, 'missing') : outside, path)
    await expect(call('note/confirm', { ...input, fileName: 'evil.md' })).rejects.toThrow('invalid-path')
    await rm(path)
  }
  expect(await readdir(outside)).toEqual([])
})

it('restores index, target, cache and old file when a later private write is blocked', async () => {
  const { call, ids, vault, dataDir, tree } = await notes()
  const input = { ...ids, fileName: 'Original.md', markdown: 'v1' }
  await call('note/confirm', input)
  const folder = join(vault, 'Study')
  const index = await readFile(join(folder, 'index.md'))
  const old = await readFile(join(folder, 'nodes/Original.md'))
  const dir = join(dataDir, 'trees', tree.id)
  const outside = await temporary()
  await symlink(outside, join(dir, 'drafts'))
  await expect(call('note/confirm', { ...input, fileName: 'New.md', markdown: 'v2' })).rejects.toThrow('invalid-path')
  await expect(call('note/saveDraft', { ...ids, markdown: 'unsafe' })).rejects.toThrow('invalid-path')
  expect(await readFile(join(folder, 'index.md'))).toEqual(index)
  expect(await readFile(join(folder, 'nodes/Original.md'))).toEqual(old)
  expect(await readdir(join(folder, 'nodes'))).toEqual(['Original.md'])
  expect(await readFile(join(dir, 'confirmed', ids.nodeId + '.md'), 'utf8')).toBe('v1')
  expect(await readdir(outside)).toEqual([])
  expect((await call('tree/get', { treeId: tree.id })).tree.nodes[ids.nodeId]!.confirmedNote?.revision).toBe(1)
})

it('isolates settings, exploration and auto-created workspaces even through aliases', async () => {
  const { vault, dataDir, call } = await notes()
  const alias = join(dataDir, 'alias')
  await symlink(vault, alias)
  await expect(call('config/update', { dataDir: alias })).rejects.toThrow('invalid-path')
  await expect(call('config/update', { vaultPath: dataDir })).rejects.toThrow('invalid-path')
  for (const dir of [vault, alias]) {
    await expect(call('tree/create', { title: 'Test', initialPrompt: 'Test', cwd: join(dir, 'new') }))
      .rejects.toThrow('invalid-path')
  }
  expect(await readdir(vault)).toEqual([])
})

it('protects a preexisting file on first publication and never clobbers another node', async () => {
  const { call, ids, rpc, vault, branch } = await notes()
  const dir = join(vault, 'Study', 'nodes')
  await mkdir(dir, { recursive: true })
  const file = join(dir, 'User.md')
  await writeFile(file, 'My own file')
  const request = { ...ids, fileName: 'User.md', markdown: 'Edited' }
  expect(await rpc.call('/learnbranch', 'note/confirm', request)).toMatchObject({
    ok: false, error: { code: 'learnbranch/vault-conflict', details: {
      expectedSha256: '', actualSha256: hash('My own file'), diskMarkdown: 'My own file',
    } },
  })
  const root = await call('note/confirm', { ...request, conflictResolution: 'save-as' })
  expect(root.fileName).toBe('User-2.md')
  expect(await readFile(file, 'utf8')).toBe('My own file')
  const { node } = await branch()
  await expect(call('note/confirm', {
    ...request, nodeId: node.id, fileName: root.fileName, markdown: 'Child', conflictResolution: 'overwrite',
  })).rejects.toThrow('learnbranch/conflict')
  expect(await readFile(join(dir, root.fileName), 'utf8')).toContain('Edited')
})

it('deduplicates concurrent confirmations and preserves a user frontmatter block verbatim', async () => {
  const { call, ids, vault, tree } = await notes()
  const markdown = '---\ncustom_tag: true\n---\n\n# My title\n'
  const confirmed = await Promise.all([1, 2, 3].map(() => call('note/confirm', { ...ids, markdown, fileName: 'CON.md' })))
  expect(confirmed.map(r => r.node.confirmedNote?.revision)).toEqual([1, 1, 1])
  expect(confirmed.filter(r => r.unchanged)).toHaveLength(2)
  const note = await call('note/getDraft', ids)
  expect(note.markdown).toBe(markdown)
  expect(note.suggestedFileName).toBe('_CON.md')
  expect(note.externalModified).toBe(false)
  expect(note.confirmedNote?.contentSha256).toBe(hash(await readFile(join(vault, tree.vaultFolderName, 'nodes/_CON.md'), 'utf8')))
  expect((await readdir(vault, { recursive: true })).some(name => name.includes('.tmp-'))).toBe(false)
})

it.each(['link', 'file'])('reads draft and confirmed cache offline when the nodes directory becomes a %s', async kind => {
  const { call, ids, agents, branch, vault, dataDir } = await notes()
  const input = { ...ids, fileName: 'Original.md', markdown: 'Verified body' }
  await call('note/confirm', input)
  const dir = join(vault, 'Study', 'nodes')
  const outside = await temporary()
  const sentinel = join(outside, 'Original.md')
  await writeFile(sentinel, 'Do not read or replace')
  await rm(dir, { recursive: true })
  if (kind === 'link') await symlink(outside, dir)
  else await writeFile(dir, 'offline')

  expect(await call('note/getDraft', ids)).toMatchObject({
    markdown: 'Verified body', source: 'confirmed', externalModified: false,
  })
  await call('note/saveDraft', { ...ids, markdown: 'Private draft' })
  expect(await call('note/getDraft', ids)).toMatchObject({
    markdown: 'Private draft', source: 'draft', externalModified: false,
  })
  await branch()
  expect(agents.inject).toHaveBeenCalledWith(expect.objectContaining({
    content: [{ type: 'text', text: expect.stringContaining('Verified body') }],
  }))
  await expect(call('note/readExternal', ids)).rejects.toThrow('learnbranch/invalid-path')
  for (const conflictResolution of [undefined, 'overwrite', 'save-as'] as const) {
    await expect(call('note/confirm', { ...input, markdown: 'Rejected', conflictResolution }))
      .rejects.toThrow('learnbranch/invalid-path')
  }
  expect(await readFile(sentinel, 'utf8')).toBe('Do not read or replace')
  expect(await readdir(outside)).toEqual(['Original.md'])
  if (kind === 'file') expect(await readFile(dir, 'utf8')).toBe('offline')

  await rm(join(dataDir, 'trees', ids.treeId, 'confirmed', ids.nodeId + '.md'))
  await expect(branch()).rejects.toThrow('learnbranch/no-content')
  expect(agents.inject).toHaveBeenCalledOnce()
})

it('only overwrites the specific disk version that was reviewed, including after a second edit or deletion', async () => {
  const { call, ids, vault } = await notes()
  const first = await call('note/confirm', { ...ids, markdown: 'Published', fileName: 'Reviewed.md' })
  const file = join(vault, 'Study', first.relativePath)
  await writeFile(file, 'External version A')
  const observed = (await call('note/getDraft', ids)).externalConflict!
  expect(observed.diskMarkdown).toBe('External version A')
  const overwrite = { ...ids, markdown: 'Mine', conflictResolution: 'overwrite' as const,
    overwriteTarget: { fileName: observed.fileName, actualSha256: observed.actualSha256 } }
  await writeFile(file, 'External version B')
  await expect(call('note/confirm', overwrite)).rejects.toMatchObject({
    code: 'learnbranch/vault-conflict', details: { diskMarkdown: 'External version B', changedAgain: true },
  })
  expect(await readFile(file, 'utf8')).toBe('External version B')
  expect((await call('note/getDraft', ids)).confirmedNote?.revision).toBe(1)
  await expect(call('note/confirm', { ...overwrite, overwriteTarget: undefined })).rejects.toThrow('vault-conflict')
  await rm(file)
  await expect(call('note/confirm', overwrite)).rejects.toThrow('learnbranch/conflict')
  await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' })
  await writeFile(file, 'External version C')
  const fresh = (await call('note/getDraft', ids)).externalConflict!
  const result = await call('note/confirm', { ...overwrite,
    overwriteTarget: { fileName: fresh.fileName, actualSha256: fresh.actualSha256 } })
  expect(result.node.confirmedNote?.revision).toBe(2)
  expect(await readFile(file, 'utf8')).toContain('Mine')
})
