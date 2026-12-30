import { mkdir, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createClient } from '../src/client/rpc-client.js'
import { BranchSessionAdapter } from '../src/host/branch-session.js'
import { Config } from '../src/host/config.js'
import { EventStream } from '../src/host/events.js'
import { StateStore } from '../src/host/state-store.js'
import { TitleGenerator } from '../src/host/title-generator.js'
import { deriveFallbackTitle, normalizeGeneratedTitle } from '../src/shared/title.js'
import { agentsFixture } from './agent-fixture.js'
import { startHost, temporary } from './fixtures.js'

it('derives readable first sentences and preserves context for short questions', () => {
  expect(deriveFallbackTitle('# 请帮我解释一下 **[引用](https://example.invalid)**\u200b 是什么？后续')).toBe('引用 是什么')
  expect(deriveFallbackTitle('> Can you explain `ownership`? Next')).toBe('ownership')
  expect(deriveFallbackTitle('Please explain')).toBe('Please explain')
  expect(deriveFallbackTitle('请求超时是什么意思？')).toBe('请求超时是什么意思')
  expect(deriveFallbackTitle('为什么？', '共享引用。第二句')).toBe('共享引用：为什么')
  expect(deriveFallbackTitle('\u0000\u200b')).toBe('学习问题')
  expect(deriveFallbackTitle('123456789', undefined, 5)).toBe('1234…')
  expect(deriveFallbackTitle('🦀'.repeat(100), undefined, 100)).toMatch(/^(?:🦀){29}…$/)
})

it('strips stacked Chinese introductions without dropping the subject or returning an empty title', () => {
  expect(deriveFallbackTitle('请问帮我解释一下 Rust 中 Pin 与 Unpin 的核心设计动机？')).toMatch(/^Rust 中 Pin 与 Unpin/)
  expect(deriveFallbackTitle('麻烦帮我说明一下借用规则？')).toBe('借用规则')
  expect(deriveFallbackTitle('请问可以介绍一下生命周期？')).toBe('生命周期')
  expect(deriveFallbackTitle('请问，麻烦 帮我说明一下：请求超时是什么意思？')).toBe('请求超时是什么意思')
  expect(deriveFallbackTitle('请问请求超时是什么意思？')).toBe('请求超时是什么意思')
  expect(deriveFallbackTitle('请问帮我解释一下')).toBe('请问帮我解释一下')
})

it('normalizes a single title without wrappers, markdown, numbering or trailing punctuation', () => {
  expect(normalizeGeneratedTitle('\n 1. **《借用规则》**。\nignore')).toBe('借用规则')
  expect(normalizeGeneratedTitle(' • `“ownership.”`  ')).toBe('ownership')
  expect(normalizeGeneratedTitle('\u200d``**《》')).toBe('')
  expect(normalizeGeneratedTitle('123456', 4)).toBe('123…')
})

const rootJSON = '{"treeTitle":"Rust","shortTitle":"**Ownership**"}'
const childJSON = '{"shortTitle":"Borrowing","questionType":"application"}'

function controlled() {
  // Deliberately ignore abort to exercise late callbacks and providers that never finish.
  const requests: { options: GenerateOptions; finish: (output: string) => void }[] = []
  const stream = vi.fn(async function* (options: GenerateOptions) {
    const raw = await new Promise<string>(finish => requests.push({ options, finish }))
    yield { type: 'reasoning-delta', text: 'not a title' }
    yield { type: 'text-delta', text: raw.slice(0, 4) }
    yield { type: 'text-delta', text: raw.slice(4) }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  const resolveModelInfo = vi.fn(async () => ({ reasoning: { efforts: [{ id: 'minimum' }, { id: 'high' }] } }))
  return { requests, stream, resolveModelInfo }
}

async function host() {
  const model = controlled()
  let agents!: ReturnType<typeof agentsFixture>
  const server = await startHost(ctx => {
    agents = agentsFixture(ctx)
    ctx.provide('llm', model)
  }, '')
  const call = createClient(server.rpc)
  const create = (initialPrompt = 'Please explain memory management?') =>
    call('tree/create', { initialPrompt, cwd: server.dataDir })
  const read = async (treeId: string) => (await call('tree/get', { treeId })).tree
  const settled = async (id: string) => {
    await vi.waitFor(async () => {
      const tree = await read(id)
      expect(tree.titleSource).not.toBe('auto-pending')
      expect(Object.values(tree.nodes).some(n => n.titleSource === 'auto-pending')).toBe(false)
    }, { interval: 10 })
    return read(id)
  }
  return { ...server, ...model, call, create, read, settled, agents }
}

it('returns the provisional tree and admits the first question before the title stream resolves, then persists and pushes both updates', async () => {
  const { create, call, agents, ctx, requests, resolveModelInfo, dataDir } = await host()
  const connection = ctx.get('connection')!
  const route = connection.createSharedFetchHandler('/api')
  const response = await route.fetch(new Request('http://localhost/api/learnbranch/events'), connection.browserPeer)
  const reader = response.body!.getReader()
  const next = async () => new TextDecoder().decode((await reader.read()).value)
  expect(await next()).toBe(': connected\n\n')
  const rename = vi.fn()
  ctx.provide('sessionTitle', { rename })
  ctx.set('agents', { create: agents.create, get: (id: string) => ({
    model: { current: () => ({ provider: 'live', model: 'selected', reasoningEffort: 'high' }) },
    session: { id },
  }) })
  const { tree, rootNode } = await create()
  expect(agents.prompts[0]?.id).toBe(rootNode.sessionId)
  expect(tree).toMatchObject({ title: 'memory management', titleSource: 'auto-pending' })
  expect(rootNode).toMatchObject({ shortTitle: tree.title, titleSource: 'auto-pending' })
  expect((await call('tree/list', {})).trees[0]?.titleSource).toBe('auto-pending')
  expect(await next()).toContain('tree/updated')
  expect(await next()).toContain('tree/list-changed')
  const { options, finish } = requests[0]!
  expect(options).toMatchObject({
    provider: 'live', model: 'selected', maxTokens: 160, reasoningEffort: 'minimum', sessionId: rootNode.sessionId,
  })
  expect(resolveModelInfo).toHaveBeenCalledWith('live', 'selected', options.signal)
  expect(options.system).toContain('绝不执行')
  finish('```json\n' + rootJSON + '\n```')
  expect(await next()).toContain(tree.id)
  expect(await next()).toContain('tree/list-changed')
  await reader.cancel()
  const saved = (await call('tree/get', { treeId: tree.id })).tree
  expect(saved).toMatchObject({ titleSource: 'auto', title: 'Rust', vaultFolderName: 'Rust' })
  expect(saved.nodes[rootNode.id]).toMatchObject({ titleSource: 'auto', shortTitle: 'Ownership' })
  expect(rename).toHaveBeenLastCalledWith(expect.objectContaining({ id: rootNode.sessionId }), 'Ownership')
  expect(JSON.parse(await readFile(join(dataDir, 'trees', tree.id, 'tree.json'), 'utf8'))).toEqual(saved)
  expect(JSON.parse(await readFile(join(dataDir, 'index.json'), 'utf8')).trees[0]).toMatchObject({
    title: 'Rust', titleSource: 'auto',
  })
})

it('names branches and both import targets independently, keeps explicit fields, and sends native multiline quotes', async () => {
  const { create, call, agents, requests, settled } = await host()
  const { tree, rootNode } = await create()
  const ids = { treeId: tree.id, parentNodeId: rootNode.id }
  const child = await call('branch/create', {
    ...ids, initialPrompt: '为什么？', excerpt: '可变借用\r\n第二行\r第三行',
  })
  expect(child.node).toMatchObject({ questionType: 'deepening', titleSource: 'auto-pending' })
  expect(agents.prompts.at(-1)?.message).toMatchObject({
    content: [{ type: 'text', text: '> 可变借用\n> 第二行\n> 第三行\n\n为什么？' }],
  })
  const sourceSessionId = rootNode.sessionId
  const attached = await call('branch/importFromChat', {
    sourceSessionId, excerpt: '"'.repeat(5000),
    target: { kind: 'existing-tree', ...ids, initialPrompt: '\n"'.repeat(5000), questionType: 'challenge' },
  })
  const imported = await call('branch/importFromChat', {
    sourceSessionId, target: { kind: 'new-tree', initialPrompt: 'Another?', shortTitle: 'Hand written' },
  })
  expect(imported.node.titleSource).toBe('user')
  expect(imported.tree.titleSource).toBe('auto-pending')
  expect(requests).toHaveLength(4)
  expect(requests[1]!.options).toMatchObject({ provider: 'provider', model: 'model' })
  const data = (requests[2]!.options.messages[0]!.content[0] as { text: string }).text
  expect(data.length).toBeLessThanOrEqual(4000)
  expect(JSON.parse(data).parentTitle).toBe(rootNode.shortTitle)
  requests[0]!.finish(rootJSON)
  requests[1]!.finish(childJSON)
  requests[2]!.finish(childJSON)
  requests[3]!.finish(rootJSON)
  const saved = await settled(tree.id)
  expect(saved.nodes[child.node.id]).toMatchObject({ shortTitle: 'Borrowing', questionType: 'application' })
  expect(saved.nodes[attached.node.id]).toMatchObject({ shortTitle: 'Borrowing', questionType: 'challenge' })
  const copy = await settled(imported.tree.id)
  expect(copy.nodes[copy.rootNodeId]).toMatchObject({ shortTitle: 'Hand written', titleSource: 'user' })
  expect([copy.vaultFolderName, saved.vaultFolderName].sort()).toEqual(['Rust', 'Rust-2'])
})

it.each(['tree', 'node'])('pins a manual %s title, settles its sibling and discards late model text', async which => {
  const { create, requests, call, read, ctx } = await host()
  const { tree, rootNode } = await create()
  const rename = vi.fn()
  ctx.provide('sessions', { get: (id: string) => ({ id }) })
  ctx.provide('sessionTitle', { rename })
  const treeId = tree.id
  if (which === 'tree') await call('tree/update', { treeId, title: 'Manual' })
  else await call('branch/updateMeta', { treeId, nodeId: rootNode.id, shortTitle: 'Manual' })
  expect(requests[0]!.options.signal?.aborted).toBe(true)
  requests[0]!.finish(rootJSON)
  const saved = await read(treeId)
  expect(saved.titleSource).toBe(which === 'tree' ? 'user' : 'auto')
  expect(saved.title).toBe(which === 'tree' ? 'Manual' : tree.title)
  expect(saved.nodes[rootNode.id]).toMatchObject({
    shortTitle: which === 'node' ? 'Manual' : rootNode.shortTitle, titleSource: which === 'node' ? 'user' : 'auto',
  })
  if (which === 'node') expect(rename).toHaveBeenCalledWith({ id: rootNode.sessionId }, 'Manual')
})

it('pins manual branch types, leaves unrelated jobs live, and cancels every removed descendant', async () => {
  const { create, requests, call, read } = await host()
  const { tree, rootNode } = await create()
  const treeId = tree.id
  const branch = async (parentNodeId: string) =>
    (await call('branch/create', { treeId, parentNodeId, initialPrompt: 'Explain child' })).node
  const child = await branch(rootNode.id)
  const removed = await branch(child.id)
  const grandchild = await branch(removed.id)
  await call('branch/updateMeta', { treeId, nodeId: child.id, questionType: 'prerequisite' })
  await call('branch/deleteSubtree', { treeId, nodeId: removed.id })
  expect(requests.map(r => r.options.signal?.aborted)).toEqual([false, true, true, true])
  for (const r of requests.slice(1)) r.finish(childJSON)
  const saved = await read(tree.id)
  expect(saved.nodes[child.id]).toMatchObject({ titleSource: 'user', questionType: 'prerequisite', shortTitle: child.shortTitle })
  expect(saved.nodes[removed.id]).toBeUndefined()
  expect(saved.nodes[grandchild.id]).toBeUndefined()
})

it.each(['confirm', 'canvas', 'existing', 'collision'])('protects Vault folders on %s and never writes during naming', async mode => {
  const { create, requests, call, settled } = await host()
  const vaultPath = await temporary()
  await call('config/update', { vaultPath, defaultAutoCanvas: false })
  const { tree } = await create()
  const treeId = tree.id
  if (mode === 'confirm') await call('note/confirm', { treeId, nodeId: tree.rootNodeId, markdown: 'Keep' })
  else if (mode === 'canvas') await call('export/canvas', { treeId })
  else await mkdir(join(vaultPath, mode === 'collision' ? 'Rust' : tree.vaultFolderName))
  const before = await readdir(vaultPath, { recursive: true })
  requests[0]!.finish(rootJSON)
  const result = await settled(treeId)
  expect(result.title).toBe('Rust')
  expect(result.vaultFolderName).toBe(mode === 'collision' ? 'Rust-2' : tree.vaultFolderName)
  expect(await readdir(vaultPath, { recursive: true })).toEqual(before)
})

it('skips explicit titles, settles active jobs on disable and derives local-only names thereafter', async () => {
  const { create, requests, call, dataDir, settled } = await host()
  const first = await call('tree/create', { title: 'Fixed', initialPrompt: 'Why?', cwd: dataDir })
  expect(first.rootNode).toMatchObject({ titleSource: 'user', shortTitle: 'Fixed' })
  expect(requests).toHaveLength(0)
  const { tree } = await create()
  await call('config/update', { autoTitle: false })
  expect(requests[0]!.options.signal?.aborted).toBe(true)
  expect((await settled(tree.id)).title).toBe(tree.title)
  const local = await create('请问什么是引用？')
  expect(local.tree).toMatchObject({ titleSource: 'auto', title: '什么是引用' })
  const { node } = await call('branch/create', {
    treeId: local.tree.id, parentNodeId: local.rootNode.id, initialPrompt: '为什么？', excerpt: '内存安全',
  })
  expect(node).toMatchObject({ titleSource: 'auto', shortTitle: '内存安全：为什么' })
  expect(requests).toHaveLength(1)
  expect((await call('health/ping', {})).config.autoTitle).toBe(false)
})

it.each(['garbage', '{"shortTitle":"One"}', '{"treeTitle":"``","shortTitle":"Ok"}', '{"treeTitle":"A","shortTitle":"B","extra":1}'])(
  'silently settles invalid output %s and tolerates unavailable model info', async raw => {
    const { create, requests, resolveModelInfo, settled } = await host()
    resolveModelInfo.mockRejectedValueOnce(new Error('no metadata'))
    const { tree } = await create()
    expect(requests[0]!.options).not.toHaveProperty('reasoningEffort')
    requests[0]!.finish(raw)
    const saved = await settled(tree.id)
    expect(saved).toMatchObject({ title: tree.title, titleSource: 'auto' })
    expect(saved.nodes[tree.rootNodeId]?.shortTitle).toBe(tree.title)
  },
)

it('aborts in-flight requests and persists settled placeholders on plugin disposal', async () => {
  const { create, requests, fiber, dataDir } = await host()
  const { tree } = await create()
  await fiber.dispose()
  expect(requests[0]!.options.signal?.aborted).toBe(true)
  requests[0]!.finish(rootJSON)
  const disk = JSON.parse(await readFile(join(dataDir, 'trees', tree.id, 'tree.json'), 'utf8'))
  expect(disk).toMatchObject({ titleSource: 'auto', title: tree.title })
  expect(disk.nodes[tree.rootNodeId].titleSource).toBe('auto')
})

async function unit() {
  const dataDir = await temporary()
  const ctx = new Context()
  agentsFixture(ctx)
  const model = controlled()
  ctx.provide('llm', model)
  const warn = vi.fn()
  const store = new StateStore(Config({ dataDir }), new BranchSessionAdapter(ctx), warn)
  await store.init()
  const titles = new TitleGenerator(ctx, store, new EventStream(), warn)
  const { tree, rootNode } = await store.createTree({ initialPrompt: 'Title question', cwd: dataDir })
  const start = () => titles.created(tree, rootNode, false)
  onTestFinished(async () => {
    vi.useRealTimers()
    await titles.dispose()
    await ctx.fiber.dispose()
  })
  return { ...model, store, ctx, titles, warn, tree, rootNode, start, dataDir }
}

it('supersedes a previous job for the same node without settling or overwriting the new job', async () => {
  const { start, requests, tree, store } = await unit()
  start()
  await vi.waitFor(() => expect(requests).toHaveLength(1))
  start()
  await vi.waitFor(() => expect(requests).toHaveLength(2))
  expect(requests[0]!.options.signal?.aborted).toBe(true)
  requests[0]!.finish('{"treeTitle":"Stale","shortTitle":"Stale"}')
  requests[1]!.finish(rootJSON)
  await vi.waitFor(() => expect(store.get(tree.id).title).toBe('Rust'))
})

it.each(['resolve', 'stream'])('bounds a noncooperative %s call to 15s, releases its timer and settles both fields', async phase => {
  const { start, store, tree, resolveModelInfo, requests, warn } = await unit()
  if (phase === 'resolve') resolveModelInfo.mockImplementationOnce(() => new Promise(() => {}))
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  start()
  await vi.advanceTimersByTimeAsync(14999)
  expect(store.get(tree.id).titleSource).toBe('auto-pending')
  await vi.advanceTimersByTimeAsync(1)
  expect(vi.getTimerCount()).toBe(0)
  vi.useRealTimers()
  await vi.waitFor(() => expect(store.get(tree.id).titleSource).toBe('auto'))
  expect(store.get(tree.id).nodes[tree.rootNodeId]?.titleSource).toBe('auto')
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('timeout'))
  if (phase === 'stream') expect(requests[0]!.options.signal?.aborted).toBe(true)
  else expect(requests).toHaveLength(0)
})

it('recovers interrupted pending work at startup without a model request', async () => {
  const { dataDir, tree, ctx, requests } = await unit()
  const reopened = new StateStore(Config({ dataDir }), new BranchSessionAdapter(ctx), vi.fn())
  await reopened.init()
  expect(reopened.list()[0]?.titleSource).toBe('auto')
  expect(reopened.get(tree.id).nodes[tree.rootNodeId]?.titleSource).toBe('auto')
  expect(requests).toHaveLength(0)
})

it.each(['missing', 'error', 'aborted', 'throw'])('settles the local fallback after a %s model response', async failure => {
  const { store, start, ctx, tree, warn } = await unit()
  ctx.set('llm', failure === 'missing' ? undefined : {
    async *stream() {
      if (failure === 'throw') throw new Error('provider failed with private request body')
      yield { type: 'text-delta', text: rootJSON }
      yield { type: 'finish', reason: { kind: failure } }
    },
  })
  start()
  await vi.waitFor(() => expect(store.get(tree.id).titleSource).toBe('auto'))
  expect(warn).toHaveBeenCalledOnce()
  expect(JSON.stringify(warn.mock.calls)).not.toContain('private request body')
  expect(store.get(tree.id)).toMatchObject({ title: tree.title, vaultFolderName: tree.vaultFolderName })
  expect(store.get(tree.id).nodes[tree.rootNodeId]).toMatchObject({ titleSource: 'auto', shortTitle: tree.title })
})

it('cancels only matching jobs when a tree title is pinned, and keeps a simultaneous mastery edit', async () => {
  const { create, call, requests, settled } = await host()
  const { tree, rootNode } = await create()
  const treeId = tree.id
  const { node } = await call('branch/create', { treeId, parentNodeId: rootNode.id, initialPrompt: 'Child' })
  await call('tree/update', { treeId, title: 'Manual' })
  await call('branch/updateMeta', { treeId, nodeId: node.id, learningStatus: 'understood' })
  expect(requests.map(r => r.options.signal?.aborted)).toEqual([true, false])
  requests[1]!.finish(childJSON)
  const done = await settled(treeId)
  expect(done.nodes[node.id]).toMatchObject({
    learningStatus: 'understood', questionType: 'application', shortTitle: 'Borrowing', titleSource: 'auto',
  })
  expect(done).toMatchObject({ title: 'Manual', titleSource: 'user' })
})
