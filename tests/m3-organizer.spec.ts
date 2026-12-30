import { readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'yaml'
import { expect, it } from 'vitest'
import { assistant, notes } from './note-fixture.js'
import { learningMap, modelStream } from './map-fixture.js'

it('uses confirmed materials by default and writes linked, versioned reports and Canvas atomically', async () => {
  const { call, branch, tree, ids, vault, ctx, dataDir } = await notes()
  const { node } = await branch()
  const draft = learningMap(ids.nodeId)
  const stream = modelStream('```json\n' + JSON.stringify(draft) + '\n```')
  ctx.provide('llm', { stream })
  await call('note/confirm', { ...ids, markdown: 'Verified', fileName: 'Root.md' })
  await call('note/saveDraft', { ...ids, nodeId: node.id, markdown: 'Private' })
  const result = await call('export/organize', { treeId: tree.id })
  expect(result.relativePath).toMatch(/^summaries\/summary-.*\.md$/)
  expect(result.tree).toMatchObject({ status: 'organized', latestSummaryFile: result.relativePath, latestCanvasFile: 'map.canvas' })
  const first = stream.mock.calls[0]![0]
  expect(JSON.stringify(first.messages)).toContain('Verified')
  expect(JSON.stringify(first.messages)).not.toContain(node.id)
  expect(first.system).toContain('禁止编造')
  const dir = join(vault, tree.vaultFolderName)
  const report = await readFile(join(dir, result.relativePath), 'utf8')
  expect(parse(report.split('---\n')[1]!)).toMatchObject({ tree_id: tree.id, learnbranch_schema: 2 })
  expect(report).toContain('[[../nodes/Root|Study]]')
  expect(await readFile(join(dir, 'index.md'), 'utf8')).toContain('[[' + result.relativePath.slice(0, -3) + ']]')
  expect(await readFile(join(dir, 'map.canvas'), 'utf8')).toContain('Study/' + result.relativePath)
  const cached = join(dataDir, 'trees', tree.id, 'organizer/latest.json')
  expect(JSON.parse(await readFile(cached, 'utf8'))).toEqual(draft)
  await rm(join(dir, 'nodes/Root.md'))
  const secondStream = modelStream(JSON.stringify(learningMap(node.id)))
  ctx.set('llm', { stream: secondStream })
  const second = await call('export/organize', { treeId: tree.id, includeUnconfirmed: true })
  const input = JSON.stringify(secondStream.mock.calls[0]![0].messages)
  expect(input).toContain('未审校 / 探索中')
  expect(input).toContain('Private')
  expect(input).toContain('Verified')
  const text = await readFile(join(dir, second.relativePath), 'utf8')
  expect(text).toContain('Child（未审校 / 探索中）')
  expect(text).not.toContain('[[../nodes/')
  expect(second.relativePath).not.toBe(result.relativePath)
  expect((await readdir(join(dir, 'summaries')))).toHaveLength(2)
})

it('keeps unreviewed external edits out of AI organization and subtree exports', async () => {
  const { call, branch, agents, ids, tree, ctx, vault, dataDir } = await notes()
  const stream = modelStream(JSON.stringify(learningMap(ids.nodeId)))
  ctx.provide('llm', { stream })
  const { relativePath } = await call('note/confirm', { ...ids, markdown: 'Approved' })
  const dir = join(vault, tree.vaultFolderName)
  await writeFile(join(dir, relativePath), 'Unreviewed private text')
  await call('export/organize', { treeId: tree.id })
  const sent = JSON.stringify(stream.mock.calls[0]![0].messages)
  expect(sent).toContain('Approved')
  expect(sent).not.toContain('Unreviewed private text')
  const exported = await call('export/subtree', ids)
  const branchText = await readFile(join(dir, exported.relativePath), 'utf8')
  expect(branchText).toContain('Approved')
  expect(branchText).not.toContain('Unreviewed private text')
  await rm(join(dataDir, 'trees', ids.treeId, 'confirmed', ids.nodeId + '.md'))
  await expect(call('export/organize', { treeId: tree.id })).rejects.toThrow('no-content')
  await expect(branch()).rejects.toThrow('no-content')
  expect(stream).toHaveBeenCalledOnce()
  expect(agents.inject).not.toHaveBeenCalled()
  expect(await readFile(join(dir, relativePath), 'utf8')).toBe('Unreviewed private text')
})

it.each(['invalid JSON', 'missing fields', 'reviewOrder', 'sourceNodeIds', 'relatedNodeIds'])(
  'rejects %s and records the failure without storing the raw model output or changing the Vault', async kind => {
    const { call, tree, ids, branch, ctx, vault, dataDir } = await notes()
    const { node } = await branch()
    await call('note/confirm', { ...ids, markdown: 'Verified' })
    const map = learningMap(ids.nodeId)
    if (kind === 'reviewOrder') map.reviewOrder[0]!.nodeId = 'nonexistent'
    if (kind === 'sourceNodeIds') map.keyInsights[0]!.sourceNodeIds.push(node.id)
    if (kind === 'relatedNodeIds') map.openQuestions[0]!.relatedNodeIds.push(node.id)
    const raw = kind === 'invalid JSON' ? ' not JSON ' : kind === 'missing fields' ? '{}' : JSON.stringify(map)
    ctx.provide('llm', { stream: modelStream(raw) })
    const snapshot = async () => {
      const dir = join(vault, tree.vaultFolderName)
      return [await readdir(dir, { recursive: true }), await readFile(join(dir, 'index.md')), await readFile(join(dir, 'map.canvas'))]
    }
    const before = await snapshot()
    await expect(call('export/organize', { treeId: tree.id })).rejects.toThrow('invalid-model-output')
    expect(await snapshot()).toEqual(before)
    const failures = join(dataDir, 'trees', tree.id, 'organizer/_failed')
    const files = await readdir(failures)
    expect(files).toHaveLength(1)
    expect(JSON.parse(await readFile(join(failures, files[0]!), 'utf8'))).toEqual({
      treeId: tree.id, timestamp: expect.any(String), reason: expect.any(String),
    })
    expect((await call('tree/get', { treeId: tree.id })).tree.latestSummaryFile).toBeUndefined()
  },
)

it('leaves an empty Vault untouched on no content, no model, and a bad result from private drafts', async () => {
  const { call, ids, vault, ctx } = await notes()
  const input = { treeId: ids.treeId, includeUnconfirmed: true }
  await expect(call('export/organize', input)).rejects.toThrow('no-content')
  await call('note/saveDraft', { ...ids, markdown: 'Only a draft' })
  await expect(call('export/organize', input)).rejects.toThrow('llm-unavailable')
  ctx.provide('llm', { stream: modelStream('{bad}') })
  await expect(call('export/organize', input)).rejects.toThrow('invalid-model-output')
  expect(await readdir(vault)).toEqual([])
})

it('uses the latest own answer only with explicit opt-in and never publishes the raw answer or a dead link', async () => {
  const { call, ids, vault, ctx, add } = await notes()
  add('assistant/message', assistant('Only in the transcript'))
  const stream = modelStream(JSON.stringify(learningMap(ids.nodeId)))
  ctx.provide('llm', { stream })
  await expect(call('export/organize', { treeId: ids.treeId })).rejects.toThrow('no-content')
  expect(stream).not.toHaveBeenCalled()
  const report = await call('export/organize', { treeId: ids.treeId, includeUnconfirmed: true })
  const sent = JSON.stringify(stream.mock.calls[0]![0].messages)
  expect(sent).toContain('Only in the transcript')
  expect(sent).toContain('[未审校 / 探索中]')
  const content = await readFile(join(vault, 'Study', report.relativePath), 'utf8')
  expect(content).not.toContain('Only in the transcript')
  expect(content).not.toContain('[[../nodes/')
  expect(await readdir(join(vault, 'Study'))).not.toContain('map.canvas')
})
