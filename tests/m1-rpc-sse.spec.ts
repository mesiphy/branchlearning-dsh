import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createClient } from '../src/client/rpc-client.js'
import { EventStream } from '../src/host/events.js'
import { eventsPath, LearnBranchEventSchema } from '../src/shared/rpc-contract.js'
import { agentsFixture } from './agent-fixture.js'
import { startHost } from './fixtures.js'

async function setup() {
  let agents!: ReturnType<typeof agentsFixture>
  const server = await startHost(ctx => { agents = agentsFixture(ctx) })
  const call = createClient(server.rpc)
  const input = { title: 'Rust', initialPrompt: 'Why Rust?', cwd: server.dataDir }
  const url = server.origin + eventsPath
  return { ...server, agents, call, input, url }
}

it('runs all seven endpoint contracts, including lookup during first prompt and archive restoration', async () => {
  const { agents, call, input, dataDir } = await setup()
  expect(await call('tree/list', {})).toEqual({ trees: [] })
  const { tree, rootNode } = await call('tree/create', input)
  const treeId = tree.id
  expect(tree.nodes[tree.rootNodeId]).toEqual(rootNode)
  const changed = await call('tree/update', { treeId, title: 'New title', description: 'Read', vaultFolderName: 'Rust-2026' })
  expect(changed.tree).toMatchObject({ title: 'New title', description: 'Read', vaultFolderName: 'Rust-2026' })
  const { node } = await call('branch/create', {
    treeId, parentNodeId: rootNode.id, shortTitle: 'Borrow', initialPrompt: 'How?', questionType: 'deepening',
  })
  expect(agents.prompts.map(p => p.policy)).toEqual([expect.stringContaining('LearnBranch'), expect.stringContaining('LearnBranch')])
  expect(node.parentId).toBe(rootNode.id)
  const edited = await call('branch/updateMeta', { treeId, nodeId: node.id, shortTitle: 'Lifetimes', learningStatus: 'understood' })
  expect(edited.node).toMatchObject({ shortTitle: 'Lifetimes', learningStatus: 'understood' })
  expect(await call('tree/get', { treeId })).toEqual({ tree: edited.tree })
  expect((await call('tree/archive', { treeId })).tree.status).toBe('archived')
  expect((await call('tree/list', {})).trees).toEqual([])
  expect((await call('tree/list', { includeArchived: true })).trees).toMatchObject([
    { id: treeId, status: 'archived', nodeCount: 2, confirmedCount: 0, description: 'Read' },
  ])
  expect((await call('tree/archive', { treeId, archived: false })).tree.status).toBe('active')
  await call('config/update', { maxNodesPerTree: 2 })
  expect(JSON.parse(await readFile(join(dataDir, 'settings.json'), 'utf8'))).toEqual({ maxNodesPerTree: 2 })
})

it('validates strict shapes, tree identity, folder collisions, node type, cut availability and capacity', async () => {
  const { agents, call, input, rpc } = await setup()
  const { tree, rootNode } = await call('tree/create', input)
  const treeId = tree.id
  const branch = { treeId, parentNodeId: rootNode.id, shortTitle: 'A', initialPrompt: 'What?', questionType: 'deepening' }
  const other = (await call('tree/create', input)).tree
  for (const [endpoint, payload, code] of [
    ['tree/list', { unexpected: true }, 'bad-request'],
    ['tree/get', { treeId: '../escape' }, 'not-found'],
    ['tree/create', { ...input, initialPrompt: ' ' }, 'bad-request'],
    ['tree/create', { ...input, modelSelection: { provider: 'x', model: 'y', unknown: 1 } }, 'bad-request'],
    ['tree/update', { treeId }, 'bad-request'],
    ['tree/update', { treeId, vaultFolderName: 'dir/../evil' }, 'bad-request'],
    ['tree/update', { treeId, vaultFolderName: other.vaultFolderName.toUpperCase() }, 'conflict'],
    ['tree/archive', { treeId: 'missing' }, 'not-found'],
    ['branch/create', { ...branch, parentNodeId: '__proto__' }, 'not-found'],
    ['branch/create', { ...branch, questionType: 'root' }, 'bad-request'],
    ['branch/create', { ...branch, shortTitle: 'A'.repeat(61) }, 'bad-request'],
    ['branch/updateMeta', { treeId, nodeId: rootNode.id }, 'bad-request'],
    ['branch/updateMeta', { treeId, nodeId: rootNode.id, questionType: 'challenge' }, 'bad-request'],
  ] as const) {
    expect(await rpc.call('/learnbranch', endpoint, payload)).toMatchObject({ ok: false, error: { code: 'learnbranch/' + code } })
  }
  agents.logs.get(rootNode.sessionId)!.pop()
  expect(await rpc.call('/learnbranch', 'branch/create', branch)).toMatchObject({ error: { code: 'learnbranch/fork-unavailable' } })
  await call('config/update', { maxNodesPerTree: 1 })
  expect(await rpc.call('/learnbranch', 'branch/create', branch)).toMatchObject({ error: { code: 'learnbranch/limit-exceeded' } })
  expect(agents.observeSession).toHaveBeenCalledOnce()
})

it('protects SSE, broadcasts committed changes to multiple readers and closes an active stream on unload', async () => {
  const { call, url, token, input, fiber } = await setup()
  expect((await fetch(url)).status).toBe(401)
  const connect = async (signal?: AbortSignal) => {
    const response = await fetch(url, { headers: { authorization: token }, signal })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8')
    expect(response.headers.get('cache-control')).toBe('no-cache, no-transform')
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    async function frame() {
      while (!buffer.includes('\n\n')) {
        const { done, value } = await reader.read()
        if (done) return ''
        buffer += decoder.decode(value, { stream: true })
      }
      const end = buffer.indexOf('\n\n')
      const value = buffer.slice(0, end)
      buffer = buffer.slice(end + 2)
      return value
    }
    expect(await frame()).toBe(': connected')
    return frame
  }
  const first = await connect()
  const controller = new AbortController()
  const second = await connect(controller.signal)
  const { tree } = await call('tree/create', input)
  const created = await first()
  expect(created).toBe(await second())
  expect(created).toContain('event: learnbranch\ndata: ')
  expect(LearnBranchEventSchema.parse(JSON.parse(created.split('data: ')[1]!))).toEqual({
    type: 'tree/updated', treeId: tree.id, updatedAt: tree.updatedAt,
  })
  controller.abort()
  expect(await first()).toContain('tree/list-changed')
  const { node } = await call('branch/create', {
    treeId: tree.id, parentNodeId: tree.rootNodeId, shortTitle: 'A', initialPrompt: 'A?', questionType: 'challenge',
  })
  expect(await first()).toContain('tree/updated')
  await call('branch/updateMeta', { treeId: tree.id, nodeId: node.id, learningStatus: 'todo' })
  expect(await first()).toContain('tree/updated')
  await call('tree/update', { treeId: tree.id, title: 'New' })
  expect(await first()).toContain('tree/updated')
  await call('tree/archive', { treeId: tree.id })
  expect(await first()).toContain('tree/updated')
  expect(await first()).toContain('tree/list-changed')
  await fiber.dispose()
  expect(await first()).toBe('')
})

it('sends 25-second heartbeats and cleans timers on abort, stream cancel and plugin disposal', async () => {
  vi.useFakeTimers()
  try {
    const events = new EventStream()
    const open = async (signal?: AbortSignal) => {
      const response = await events.route.fetch(new Request('http://localhost' + eventsPath, { signal }))
      const reader = response.body!.getReader()
      await reader.read()
      return reader
    }
    const controller = new AbortController()
    const a = await open(controller.signal)
    const b = await open()
    const c = await open()
    vi.advanceTimersByTime(25_000)
    for (const reader of [a, b, c]) expect(new TextDecoder().decode((await reader.read()).value)).toBe(': ping\n\n')
    controller.abort()
    expect((await a.read()).done).toBe(true)
    expect(vi.getTimerCount()).toBe(2)
    await b.cancel()
    expect(vi.getTimerCount()).toBe(1)
    events.close()
    expect(vi.getTimerCount()).toBe(0)
    expect((await c.read()).done).toBe(true)
  } finally {
    vi.useRealTimers()
  }
})

// Close the transport side without cancelling the reader or aborting its request.
// A subsequent enqueue/close will throw the real Web Streams invalid-state error.
async function openStream(open: () => Promise<Response>) {
  const enqueue = vi.spyOn(ReadableStreamDefaultController.prototype, 'enqueue')
  try {
    const response = await open()
    const reader = response.body!.getReader()
    const read = async () => new TextDecoder().decode((await reader.read()).value)
    expect(await read()).toBe(': connected\n\n')
    const controller = enqueue.mock.contexts[0]
    if (!(controller instanceof ReadableStreamDefaultController)) throw new Error('Missing SSE controller')
    return { read, disconnect: () => controller.close() }
  } finally {
    enqueue.mockRestore()
  }
}

it('isolates initial enqueue, heartbeat and close failures without leaking timers', async () => {
  vi.useFakeTimers()
  const streams = new EventStream()
  const open = () => streams.route.fetch(new Request('http://localhost' + eventsPath))
  try {
    const enqueue = vi.spyOn(ReadableStreamDefaultController.prototype, 'enqueue')
    enqueue.mockImplementationOnce(function (this: ReadableStreamDefaultController) {
      this.close()
      throw new TypeError('disconnected before first byte')
    })
    try {
      const failed = await open()
      expect((await failed.body!.getReader().read()).done).toBe(true)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      enqueue.mockRestore()
    }

    const broken = await openStream(open)
    const healthy = await openStream(open)
    broken.disconnect()
    vi.advanceTimersByTime(25_000)
    expect(vi.getTimerCount()).toBe(1)
    expect(await healthy.read()).toBe(': ping\n\n')
    const event = { type: 'tree/list-changed' as const, updatedAt: new Date().toISOString() }
    streams.broadcast(event)
    expect(await healthy.read()).toBe('event: learnbranch\ndata: ' + JSON.stringify(event) + '\n\n')
    healthy.disconnect()
    const last = await openStream(open)
    streams.close()
    expect(await last.read()).toBe('')
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    streams.close()
    vi.useRealTimers()
  }
})

it('keeps committed RPCs successful and delivers every event past a broken first subscriber', async () => {
  const { ctx, input, url, call, fiber, agents } = await setup()
  const connection = ctx.get('connection')!
  const route = connection.createSharedFetchHandler('/api')
  const open = () => route.fetch(new Request(url), connection.browserPeer)
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  try {
    const broken = await openStream(open)
    const healthy = await openStream(open)
    expect(vi.getTimerCount()).toBe(2)
    broken.disconnect()
    const { tree } = await call('tree/create', input)
    expect(vi.getTimerCount()).toBe(1)
    const updated = { type: 'tree/updated', treeId: tree.id, updatedAt: tree.updatedAt }
    const changed = { type: 'tree/list-changed', updatedAt: tree.updatedAt }
    for (const event of [updated, changed]) {
      expect(await healthy.read()).toBe('event: learnbranch\ndata: ' + JSON.stringify(event) + '\n\n')
    }
    expect((await call('tree/list', {})).trees.map(t => t.id)).toEqual([tree.id])
    expect(agents.create).toHaveBeenCalledOnce()

    healthy.disconnect()
    const next = await openStream(open)
    const branch = await call('branch/create', {
      treeId: tree.id, parentNodeId: tree.rootNodeId, shortTitle: 'Child', initialPrompt: 'Why?', questionType: 'deepening',
    })
    expect(await next.read()).toBe('event: learnbranch\ndata: ' + JSON.stringify({
      ...updated, updatedAt: branch.tree.updatedAt,
    }) + '\n\n')
    expect(vi.getTimerCount()).toBe(1)
    await fiber.dispose()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})
