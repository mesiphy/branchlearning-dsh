import fs, { readFile, readdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { parse } from 'yaml'
import { BranchSessionAdapter } from '../src/host/branch-session.js'
import { buildCanvas } from '../src/host/canvas-builder.js'
import { Config } from '../src/host/config.js'
import { NoteExtractor } from '../src/host/note-extractor.js'
import { StateStore } from '../src/host/state-store.js'
import { agentsFixture } from './agent-fixture.js'
import { temporary } from './fixtures.js'
import { notes } from './note-fixture.js'
import { learningMap, modelStream } from './map-fixture.js'

afterEach(() => { vi.restoreAllMocks() })

async function hierarchy() {
  const dataDir = await temporary()
  const vault = await temporary()
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  agentsFixture(ctx)
  const archiveSession = vi.fn(async (_id: string) => {})
  ctx.provide('workspaceRegistry', { archiveSession })
  const warn = vi.fn()
  const store = new StateStore(Config({ dataDir, vaultPath: vault }), new BranchSessionAdapter(ctx), warn)
  await store.init()
  const extractor = new NoteExtractor(ctx)
  const { tree, rootNode } = await store.createTree({ title: 'Tree', initialPrompt: 'Root?', cwd: dataDir })
  const treeId = tree.id
  const child = async (parentNodeId: string, shortTitle: string) => (await store.createBranch({
    treeId, parentNodeId, shortTitle, questionType: 'deepening', initialPrompt: shortTitle + '?',
  })).node
  const a = await child(rootNode.id, 'A')
  const b = await child(a.id, 'B')
  const c = await child(b.id, 'C')
  const ref = (nodeId: string) => ({ treeId, nodeId })
  for (const node of [rootNode, a, c]) {
    await store.confirm({ ...ref(node.id), fileName: node.shortTitle, markdown: 'body-' + node.shortTitle }, extractor)
  }
  await store.writeDraft({ ...ref(a.id), markdown: 'draft-A' })
  return { store, archiveSession, warn, rootNode, treeId, a, b, c, ref, extractor, dataDir, folder: join(vault, 'Tree') }
}

it('builds deterministic, disjoint file nodes with the nearest rendered ancestor and no dangling edges', async () => {
  const { store, rootNode, treeId, a, c, folder } = await hierarchy()
  const tree = store.get(treeId)
  const selected = new Set([rootNode.id, a.id, c.id])
  const canvas = buildCanvas(tree, selected, 'summaries/map.md')
  expect(canvas).toEqual(buildCanvas(tree, selected, 'summaries/map.md'))
  expect(canvas.nodes.map(n => n.file)).toEqual(['Tree/nodes/Tree.md', 'Tree/nodes/A.md', 'Tree/nodes/C.md', 'Tree/summaries/map.md'])
  for (const node of canvas.nodes) {
    expect(node.color).toMatch(/^[1-6]$/)
    for (const other of canvas.nodes) {
      if (node === other) continue
      expect(Math.abs(node.x - other.x) >= node.width || Math.abs(node.y - other.y) >= node.height).toBe(true)
    }
  }
  expect(canvas.edges).toContainEqual({
    id: 'edge-' + c.id, fromNode: a.id, toNode: c.id, fromSide: 'bottom', toSide: 'top',
  })
  for (const edge of canvas.edges) {
    expect(selected.has(edge.fromNode) && selected.has(edge.toNode)).toBe(true)
  }
  expect(JSON.parse(await readFile(join(folder, 'map.canvas'), 'utf8'))).toEqual(buildCanvas(tree, selected))
})

it('supports explicit Canvas with auto generation off, ordered subtree export, safe names and no clobber', async () => {
  const { call, ids, branch, vault, ctx } = await notes()
  const { node } = await branch()
  await call('config/update', { defaultAutoCanvas: false })
  await expect(call('export/subtree', ids)).rejects.toThrow('no-content')
  await call('note/confirm', { ...ids, markdown: 'root text' })
  await call('note/confirm', { ...ids, nodeId: node.id, markdown: 'child text' })
  const folder = join(vault, 'Study')
  expect(await readdir(folder)).not.toContain('map.canvas')
  const canvas = await call('export/canvas', { treeId: ids.treeId })
  expect(canvas).toMatchObject({ relativePath: 'map.canvas', nodeCount: 2, edgeCount: 1, tree: { latestCanvasFile: 'map.canvas' } })
  const exported = await call('export/subtree', { ...ids, fileName: 'Combined' })
  expect(exported).toEqual({ relativePath: 'branches/Combined.md', fileName: 'Combined.md', includedNodeIds: [ids.nodeId, node.id] })
  const report = await readFile(join(folder, exported.relativePath), 'utf8')
  expect(parse(report.split('---\n')[1]!).node_id).toBe(ids.nodeId)
  expect(report).toContain('## Study\n\nroot text\n\n### Child\n\nchild text')
  await expect(call('export/subtree', { ...ids, fileName: '../escape.md' })).rejects.toThrow('invalid-path')
  await expect(call('export/subtree', { ...ids, fileName: 'Combined' })).rejects.toThrow('vault-conflict')
  await expect(call('branch/deleteSubtree', ids)).rejects.toThrow('bad-request')
  const archiveSession = vi.fn(async (_id: string) => {})
  ctx.provide('workspaceRegistry', { archiveSession })
  const result = await call('branch/deleteSubtree', { ...ids, nodeId: node.id })
  expect(result.deletedNodeIds).toEqual([node.id])
  expect(await readFile(join(folder, 'map.canvas'), 'utf8')).not.toContain(node.id)
  expect(archiveSession).toHaveBeenCalledExactlyOnceWith(node.sessionId)
})

it('moves exact bytes to trash before archiving, removes private caches and reverse lookups, and tolerates archive failure', async () => {
  const { store, treeId, a, b, c, ref, archiveSession, warn, folder, dataDir, rootNode } = await hierarchy()
  const original = Buffer.from([0x41, 0x80, 0x42])
  await writeFile(join(folder, 'nodes/C.md'), original)
  archiveSession.mockRejectedValueOnce(new Error('busy'))
  const result = await store.deleteSubtree(ref(a.id))
  expect(result.deletedNodeIds).toEqual([a.id, b.id, c.id])
  expect(result.trashPath).toMatch(/^\.trash\//)
  expect(await readFile(join(folder, result.trashPath!, 'nodes/C.md'))).toEqual(original)
  expect(await readdir(join(folder, 'nodes'))).toEqual(['Tree.md'])
  const local = join(dataDir, 'trees', treeId)
  expect(await readdir(join(local, 'drafts'))).toEqual([])
  expect(await readdir(join(local, 'confirmed'))).toEqual([rootNode.id + '.md'])
  expect((await readFile(join(folder, 'index.md'), 'utf8'))).not.toContain('nodes/A')
  expect(JSON.parse(await readFile(join(folder, 'map.canvas'), 'utf8')).nodes).toHaveLength(1)
  expect(Object.keys(store.get(treeId).nodes)).toEqual([rootNode.id])
  expect(store.findBySessionId(rootNode.sessionId)).toBeDefined()
  for (const node of [a, b, c]) expect(store.findBySessionId(node.sessionId)).toBeUndefined()
  expect(archiveSession.mock.calls.flat()).toEqual([a.sessionId, b.sessionId, c.sessionId])
  expect(warn).toHaveBeenCalledOnce()
})

async function snapshot(folder: string) {
  const paths = await readdir(folder, { recursive: true, withFileTypes: true })
  const entries = paths.filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name))
  return Object.fromEntries(await Promise.all(entries.map(async path => [path, await readFile(path)])))
}

it.each(['map.canvas', 'index.md', 'tree.json', 'index.json'])('undoes the entire delete on a late %s write failure', async file => {
  const { store, treeId, a, b, c, ref, archiveSession, folder, dataDir } = await hierarchy()
  const tree = store.get(treeId)
  const before = [await snapshot(folder), await snapshot(dataDir)]
  const rename = fs.rename
  vi.spyOn(fs, 'rename').mockImplementation(async (src, dst) => {
    if (String(dst).endsWith('/' + file)) throw new Error('simulated I/O error')
    return rename(src, dst)
  })
  await expect(store.deleteSubtree(ref(a.id))).rejects.toThrow('simulated I/O error')
  expect([await snapshot(folder), await snapshot(dataDir)]).toEqual(before)
  expect(await readdir(folder)).not.toContain('.trash')
  expect(store.get(treeId)).toEqual(tree)
  for (const node of [a, b, c]) expect(store.findBySessionId(node.sessionId)).toEqual(ref(node.id))
  expect(archiveSession).not.toHaveBeenCalled()
})

it('rejects an escaping trash link and protects existing files from a foreign index', async () => {
  const { store, a, treeId, ref, folder, archiveSession } = await hierarchy()
  const outside = await temporary()
  await symlink(outside, join(folder, '.trash'))
  await expect(store.deleteSubtree(ref(a.id))).rejects.toMatchObject({ code: 'learnbranch/invalid-path' })
  expect(await readdir(outside)).toEqual([])
  await writeFile(join(folder, 'index.md'), 'Foreign file')
  await expect(store.canvas({ treeId })).rejects.toMatchObject({ code: 'learnbranch/conflict' })
  expect(archiveSession).not.toHaveBeenCalled()
})

it('rolls back summary, cache, canvas and index on private metadata failure', async () => {
  const { call, ids, ctx, dataDir, vault } = await notes()
  await call('note/confirm', { ...ids, markdown: 'A' })
  ctx.provide('llm', { stream: modelStream(JSON.stringify(learningMap(ids.nodeId))) })
  const before = [await snapshot(vault), await snapshot(dataDir)]
  const rename = fs.rename
  vi.spyOn(fs, 'rename').mockImplementation(async (src, dst) => {
    if (String(dst).endsWith('/tree.json')) throw new Error('simulated error')
    return rename(src, dst)
  })
  await expect(call('export/organize', { treeId: ids.treeId })).rejects.toThrow('learnbranch/internal')
  expect([await snapshot(vault), await snapshot(dataDir)]).toEqual(before)
})

it('restores a first trashed note if moving the second one fails', async () => {
  const { store, treeId, a, c, ref, archiveSession, folder, dataDir } = await hierarchy()
  const before = [await snapshot(folder), await snapshot(dataDir)]
  const unlink = fs.unlink
  vi.spyOn(fs, 'unlink').mockImplementation(async path => {
    if (String(path) === join(folder, 'nodes/C.md')) throw new Error('cannot unlink second note')
    return unlink(path)
  })
  await expect(store.deleteSubtree(ref(a.id))).rejects.toThrow('cannot unlink second note')
  expect([await snapshot(folder), await snapshot(dataDir)]).toEqual(before)
  expect(await readdir(folder)).not.toContain('.trash')
  expect(store.get(treeId).nodes[c.id]).toBeDefined()
  expect(store.findBySessionId(a.sessionId)).toEqual(ref(a.id))
  expect(archiveSession).not.toHaveBeenCalled()
})

it('never deletes a concurrent replacement or the only remaining recovery copy', async () => {
  const { store, treeId, a, ref, archiveSession, folder, dataDir } = await hierarchy()
  const source = join(folder, 'nodes/A.md')
  const bytes = await readFile(source)
  const rename = fs.rename
  vi.spyOn(fs, 'rename').mockImplementation(async (src, dst) => {
    if (String(dst) === join(dataDir, 'trees', treeId, 'tree.json')) {
      await writeFile(source, 'Concurrent edit', { flag: 'wx' })
      throw new Error('metadata write failed')
    }
    return rename(src, dst)
  })
  await expect(store.deleteSubtree(ref(a.id))).rejects.toMatchObject({ code: 'learnbranch/conflict' })
  expect(await readFile(source, 'utf8')).toBe('Concurrent edit')
  const [entry] = await readdir(join(folder, '.trash'))
  expect(await readFile(join(folder, '.trash', entry!, 'nodes/A.md'))).toEqual(bytes)
  expect(store.findBySessionId(a.sessionId)).toEqual(ref(a.id))
  expect(archiveSession).not.toHaveBeenCalled()
})

it('rolls back a new confirmation when the automatic Canvas target cannot be published', async () => {
  const { ids, call, dataDir, vault } = await notes()
  const input = { ...ids, markdown: 'Private draft' }
  await call('note/saveDraft', input)
  const before = await snapshot(dataDir)
  const link = fs.link
  vi.spyOn(fs, 'link').mockImplementation(async (src, dst) => {
    if (String(dst).endsWith('/map.canvas')) throw Object.assign(new Error('disk failure'), { code: 'EIO' })
    return link(src, dst)
  })
  await expect(call('note/confirm', input)).rejects.toThrow('learnbranch/internal')
  expect(await snapshot(dataDir)).toEqual(before)
  expect(await snapshot(vault)).toEqual({})
  expect(await call('note/getDraft', ids)).toMatchObject({ source: 'draft', markdown: input.markdown })
})
