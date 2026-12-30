import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, relative } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Config } from '../src/host/config.js'
import { atomicWrite, StateStore, TreeMutex } from '../src/host/state-store.js'
import type { Publisher } from '../src/host/branch-session.js'
import { temporary } from './fixtures.js'

const root = { title: 'A/../B\\C', initialPrompt: 'Begin' }
const branch = { shortTitle: 'child', questionType: 'challenge' as const, initialPrompt: 'Why?' }
async function open(dir?: string, send: (id: string) => void = () => {}, warn = vi.fn()) {
  const publish = async (commit?: Publisher) => {
    const info = { sessionId: randomUUID(), cwd: dir?.trim() ? dir : homedir(), forkCutSeq: 4 }
    await commit!(info, () => send(info.sessionId))
    return info
  }
  const store = new StateStore(Config(dir === undefined ? {} : { dataDir: dir }), {
    createRootSession: (_, commit) => publish(commit),
    forkChildSession: (_, commit) => publish(commit),
  }, warn)
  await store.init()
  return store
}

describe('state durability', () => {
  it.each([
    ['DSH_HOME', 'isolated'],
    ['explicit dataDir', 'custom'],
    ['blank dataDir', 'isolated'],
    ['blank DSH_HOME', '.dsh'],
    ['unset DSH_HOME', '.dsh'],
  ])('isolates private trees, index and settings with %s', async (mode, folder) => {
    const home = await temporary()
    const dir = folder === 'custom' ? join(home, folder) : join(home, folder, 'learnbranch')
    const dataDir = mode === 'explicit dataDir' ? dir : mode === 'blank dataDir' ? '   ' : undefined
    let env: string | undefined = '  ' + relative(process.cwd(), join(home, 'isolated')) + '  '
    if (mode === 'blank DSH_HOME') env = '   '
    if (mode === 'unset DSH_HOME') env = undefined
    try {
      vi.stubEnv('HOME', home)
      vi.stubEnv('USERPROFILE', home)
      vi.stubEnv('DSH_HOME', env)
      expect(homedir()).toBe(home)
      const store = await open(dataDir)
      await store.updateConfig({ autoTitle: false })
      const { tree } = await store.createTree(root)
      expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8'))).toEqual({ autoTitle: false })
      expect(JSON.parse(await readFile(join(dir, 'index.json'), 'utf8'))).toEqual({ trees: store.list() })
      expect(JSON.parse(await readFile(join(dir, 'trees', tree.id, 'tree.json'), 'utf8'))).toEqual(tree)
      expect(await readdir(home)).toEqual([folder])
      const restarted = await open(dataDir)
      expect(restarted.config.autoTitle).toBe(false)
      expect(restarted.get(tree.id)).toEqual(tree)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('serializes a key, runs independent keys concurrently and recovers after rejection', async () => {
    const mutex = new TreeMutex()
    let release!: () => void
    const barrier = new Promise<void>(resolve => { release = resolve })
    const order: string[] = []
    const a = mutex.run('a', async () => {
      order.push('a')
      await barrier
      throw new Error('failed')
    })
    const b = mutex.run('a', async () => order.push('b'))
    await mutex.run('other', async () => order.push('other'))
    expect(order).toEqual(['a', 'other'])
    release()
    await expect(a).rejects.toThrow('failed')
    await b
    expect(order).toEqual(['a', 'other', 'b'])
  })

  it('keeps simultaneous roots, branches, overrides and reverse lookups across a restart', async () => {
    const dir = await temporary()
    const store = await open(dir)
    const [a, b, c] = await Promise.all([store.createTree(root), store.createTree(root), store.createTree(root)])
    const folder = a.tree.vaultFolderName
    expect(folder).not.toMatch(/[/\\\0]|\.\./)
    expect(b.tree.vaultFolderName).toBe(folder + '-2')
    expect(c.tree.vaultFolderName).toBe(folder + '-3')
    const jobs = [a, b].flatMap(({ tree, rootNode }) => Array.from({ length: 20 }, (_, i) =>
      store.createBranch({ ...branch, treeId: tree.id, parentNodeId: rootNode.id, shortTitle: String(i) })))
    await Promise.all([...jobs, store.updateConfig({ maxNodesPerTree: 21 }), store.updateConfig({ themeMode: 'watercolor' })])
    await expect(store.createBranch({ ...branch, treeId: a.tree.id, parentNodeId: a.rootNode.id }))
      .rejects.toMatchObject({ code: 'learnbranch/limit-exceeded' })
    const restarted = await open(dir)
    expect(restarted.config).toMatchObject({ maxNodesPerTree: 21, themeMode: 'watercolor' })
    expect(restarted.list()).toEqual(store.list())
    expect(restarted.list().map(t => t.nodeCount).sort()).toEqual([1, 21, 21])
    for (const { id } of store.list()) {
      expect(restarted.get(id)).toEqual(store.get(id))
      for (const node of Object.values(store.get(id).nodes)) {
        expect(restarted.findBySessionId(node.sessionId)).toEqual({ treeId: id, nodeId: node.id })
      }
    }
    expect((await readdir(dir, { recursive: true })).filter(f => f.includes('.tmp-'))).toEqual([])
  })

  it('repairs damaged and stale indexes while isolating one corrupt tree', async () => {
    const dir = await temporary()
    const store = await open(dir)
    const good = await store.createTree(root)
    const bad = await store.createTree(root)
    const index = join(dir, 'index.json')
    await writeFile(index, '{')
    const warn = vi.fn()
    expect((await open(dir, undefined, warn)).list()).toHaveLength(2)
    expect(warn).toHaveBeenCalledOnce()
    await writeFile(join(dir, 'trees', bad.tree.id, 'tree.json'), '{')
    const restored = await open(dir, undefined, warn)
    expect(warn).toHaveBeenCalledTimes(2)
    expect(restored.list()).toHaveLength(1)
    expect(restored.get(good.tree.id)).toEqual(good.tree)
    expect(restored.findBySessionId(bad.rootNode.sessionId)).toBeUndefined()
    expect(JSON.parse(await readFile(index, 'utf8'))).toEqual({ trees: restored.list() })
  })

  it('publishes the mapping before followup and rolls back disk and memory if admission fails', async () => {
    const dir = await temporary()
    let fail = true
    let latest = ''
    const store = await open(dir, id => {
      latest = id
      const { treeId, nodeId } = store.findBySessionId(id)!
      expect(store.get(treeId).nodes[nodeId]?.sessionId).toBe(id)
      if (fail) throw new Error('rejected')
    })
    await expect(store.createTree(root)).rejects.toThrow('rejected')
    expect(store.findBySessionId(latest)).toBeUndefined()
    expect((await open(dir)).list()).toEqual([])
    fail = false
    const { tree } = await store.createTree(root)
    fail = true
    await expect(store.createBranch({ ...branch, treeId: tree.id, parentNodeId: tree.rootNodeId })).rejects.toThrow('rejected')
    expect(store.findBySessionId(latest)).toBeUndefined()
    expect(store.get(tree.id)).toEqual(tree)
    expect((await open(dir)).get(tree.id)).toEqual(tree)
  })

  it('removes temporary files even if rename fails and preserves the previous settings', async () => {
    const dir = await temporary()
    const store = await open(dir)
    const blocked = join(dir, 'settings.json')
    await mkdir(blocked)
    await expect(atomicWrite(blocked, { test: 1 })).rejects.toThrow()
    await expect(store.updateConfig({ maxNodesPerTree: 2 })).rejects.toThrow()
    expect(store.config.maxNodesPerTree).toBe(50)
    expect((await readdir(dir)).some(f => f.startsWith('.tmp-'))).toBe(false)
  })
})

it('applies dataDir changes on restart without splitting in-flight writes across directories', async () => {
  const dir = await temporary()
  const target = join(dir, 'new-directory')
  const store = await open(dir)
  await store.updateConfig({ dataDir: target, maxNodesPerTree: 7 })
  const before = await store.createTree(root)
  const next = await open(dir)
  expect(next.config).toMatchObject({ dataDir: target, maxNodesPerTree: 7 })
  expect(next.list()).toEqual([])
  const after = await next.createTree(root)
  expect(await readFile(join(dir, 'trees', before.tree.id, 'tree.json'), 'utf8')).toContain(before.rootNode.id)
  expect(await readFile(join(target, 'trees', after.tree.id, 'tree.json'), 'utf8')).toContain(after.rootNode.id)
  expect((await open(dir)).get(after.tree.id)).toEqual(after.tree)
})
