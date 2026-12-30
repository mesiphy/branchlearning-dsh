import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { expect, it, vi } from 'vitest'
import { assistant, notes } from './note-fixture.js'
import { temporary } from './fixtures.js'

async function sourceChat() {
  const fixture = await notes()
  const { agents, ids, dataDir } = fixture
  const sourceSessionId = brandString<SessionId>('session-ordinary')
  agents.options.set(sourceSessionId, { sessionId: sourceSessionId, meta: { cwd: dataDir } })
  const turns = Array.from({ length: 5 }, (_, index) => {
    const turn = index + 1
    return [
      { type: 'turn/start', data: { turn } },
      { type: 'assistant/message', data: { ...assistant('answer-' + turn), turn } },
      { type: 'turn/end', data: { turn, reason: { kind: 'completed' } } },
      { type: 'session/title', data: { title: 'after-' + turn } },
      { type: 'agent/inbox/spliced', data: { turn } },
    ]
  })
  const events = turns.flat().map((event, seq) => ({ ...event, seq, time: seq }))
  agents.logs.set(sourceSessionId, events)
  const message = (turn: number) => (events[(turn - 1) * 5 + 1]!.data as ReturnType<typeof assistant>).message.id
  const target = { kind: 'new-tree' as const, title: 'Bridge', initialPrompt: 'why?' }
  const existing = {
    kind: 'existing-tree' as const, treeId: ids.treeId, parentNodeId: ids.nodeId,
    shortTitle: 'Historical', initialPrompt: 'why?', questionType: 'challenge' as const,
  }
  return { ...fixture, sourceSessionId, message, target, existing, events }
}

it.each([1, 2])('imports only through turn %i of five into a new tree and an existing tree', async turn => {
  const { call, sourceSessionId, message, target, existing, agents, dataDir, ids } = await sourceChat()
  await call('note/confirm', { ...ids, markdown: 'unrelated parent' })
  const request = { sourceSessionId, messageId: message(turn), excerpt: 'selected' }
  const expected = (turn - 1) * 5 + 3
  const first = await call('branch/importFromChat', { ...request, target })
  expect(first.tree.originSource).toEqual({ sessionId: sourceSessionId, messageId: message(turn), cutSeq: expected, excerpt: 'selected' })
  expect(first.tree.cwd).toBe(dataDir)
  expect(first.node).toMatchObject({ parentId: null, questionType: 'root', forkCutSeq: expected, excerpt: 'selected' })
  const child = await call('branch/importFromChat', { ...request, target: existing })
  expect(child.node).toMatchObject({ parentId: ids.nodeId, forkCutSeq: expected, excerpt: 'selected' })
  for (const { node } of [first, child]) {
    const created = agents.options.get(node.sessionId)!
    expect(created.meta).toMatchObject({ origin: 'side', parentSession: sourceSessionId })
    expect(created.parentSource?.endSeq).toBe(expected + 1)
    expect(created.seed?.[expected]).toMatchObject({ type: 'session/title', data: { title: 'after-' + turn } })
    expect(created.seed?.[expected + 1]?.type).toBe('session/end-seed')
    const data = JSON.stringify(created.seed)
    expect(data).toContain('answer-' + turn)
    for (let later = turn + 1; later <= 5; later++) expect(data).not.toContain('answer-' + later)
    expect(agents.prompts.find(p => p.id === node.sessionId)?.policy).toContain('LearnBranch')
    expect(node.injectedParentNoteRev).toBeUndefined()
  }
  expect(agents.inject).not.toHaveBeenCalled()
})

it('cuts a running answer at its own sequence and excludes cold observation repairs', async () => {
  const { call, agents, sourceSessionId, message, target } = await sourceChat()
  const source = await agents.observeSession(sourceSessionId)
  agents.observeSession.mockResolvedValueOnce({ ...source, ...{ persistedEventCount: 7 } })
  const args = { sourceSessionId, target, messageId: message(2) }
  const { node } = await call('branch/importFromChat', args)
  expect(node.forkCutSeq).toBe(6)
  expect(agents.options.get(node.sessionId)?.seed?.[7]?.type).toBe('session/end-seed')
  agents.observeSession.mockResolvedValueOnce({ ...source, ...{ persistedEventCount: 7 } })
  await expect(call('branch/importFromChat', { ...args, messageId: message(3) })).rejects.toThrow('learnbranch/not-found')
})

it('uses persisted data.fork for the exact cut with a validated new cwd', async () => {
  const { ctx, call, agents, sourceSessionId, message, target, events } = await sourceChat()
  const cwd = join(await temporary(), 'workspace')
  const source = await agents.observeSession(sourceSessionId)
  const fork = vi.fn(async () => ({ close: vi.fn() }))
  Object.assign(source.data, { fork })
  agents.observeSession.mockResolvedValueOnce(source)
  const create = vi.fn(async () => ({
    agent: { session: { inheritedEventCount: 4, readEvents: async () => events.slice(0, 4) }, followup: vi.fn() },
    dispose: vi.fn(),
  }))
  ctx.set('agents', { createFromData: create })
  const imported = await call('branch/importFromChat', {
    sourceSessionId, messageId: message(1), target: { ...target, cwd, shortTitle: 'short' },
  })
  expect(imported.tree.cwd).toBe(cwd)
  expect(imported.node.shortTitle).toBe('short')
  expect(fork).toHaveBeenCalledWith(imported.node.sessionId, {
    at: 3, meta: { origin: 'side', parentSession: sourceSessionId, cwd, agentPreset: 'default' },
  })
  expect(create).toHaveBeenCalledOnce()
})

it('rejects missing answers, delegated sessions, invalid workspaces and unavailable parent targets', async () => {
  const { sourceSessionId, call, target, agents, existing, vault } = await sourceChat()
  const request = { sourceSessionId, target }
  await expect(call('branch/importFromChat', { ...request, messageId: 'missing' })).rejects.toThrow('learnbranch/not-found')
  await expect(call('branch/importFromChat', { ...request, target: { ...target, cwd: join(vault, 'new') } }))
    .rejects.toThrow('learnbranch/invalid-path')
  await expect(call('branch/importFromChat', { sourceSessionId, target: { ...existing, parentNodeId: 'absent' } }))
    .rejects.toThrow('learnbranch/not-found')
  agents.options.set(sourceSessionId, { sessionId: sourceSessionId, meta: { origin: 'subagent' } })
  await expect(call('branch/importFromChat', request)).rejects.toThrow('learnbranch/conflict')
  await call('config/update', { maxNodesPerTree: 1 })
  await expect(call('branch/importFromChat', { sourceSessionId, target: existing })).rejects.toThrow('limit-exceeded')
  await call('tree/archive', { treeId: existing.treeId })
  await expect(call('branch/importFromChat', { sourceSessionId, target: existing })).rejects.toThrow('conflict')
  expect(agents.create).toHaveBeenCalledOnce()
})

it('uses default cuts for selection imports and recalls only the matching confirmed parent', async () => {
  const { call, ids, rootNode, existing, agents } = await sourceChat()
  await call('note/confirm', { ...ids, markdown: 'verified' })
  const { node } = await call('branch/importFromChat', {
    sourceSessionId: rootNode.sessionId, target: existing, excerpt: 'question',
  })
  expect(node.forkCutSeq).toBe(2)
  expect(node.injectedParentNoteRev).toBe(1)
  expect(agents.inject).toHaveBeenCalledOnce()
})

it('rolls back an imported root when admission rejects and releases the reserved folder for retry', async () => {
  const { call, sourceSessionId, message, target, agents, dataDir } = await sourceChat()
  const trees = join(dataDir, 'trees')
  const before = await readdir(trees)
  const create = agents.create.getMockImplementation()!
  agents.create.mockImplementationOnce(async input => {
    const handle = await create(input)
    handle.agent.followup = () => { throw new Error('rejected first turn') }
    return handle
  })
  const input = { sourceSessionId, messageId: message(2), target }
  await expect(call('branch/importFromChat', input)).rejects.toThrow('learnbranch/internal')
  expect(agents.dispose).toHaveBeenCalledOnce()
  expect(await readdir(trees)).toEqual(before)
  expect((await call('tree/list', {})).trees).toHaveLength(1)
  expect((await call('branch/importFromChat', input)).tree.vaultFolderName).toBe('Bridge')
})

it.each(['turn/start', 'user/message', 'agent/inbox/spliced'])('does not cross a %s boundary after a standalone tail', async type => {
  const { call, agents, events, target, sourceSessionId, message } = await sourceChat()
  Object.assign(events[4]!, { type, surfaceOp: 'append' })
  const { node } = await call('branch/importFromChat', { sourceSessionId, messageId: message(1), target })
  expect(node.forkCutSeq).toBe(3)
  expect(agents.options.get(node.sessionId)?.seed?.[4]?.type).toBe('session/end-seed')
})

it('cuts selection imports at the requested latest-started event while the default stops at the previous answer', async () => {
  const { call, target, sourceSessionId, events } = await sourceChat()
  events.splice(22)
  const request = { sourceSessionId, excerpt: 'Quote', target }
  const previous = await call('branch/importFromChat', request)
  const open = await call('branch/importFromChat', { ...request, cutKind: 'latest-started' })
  expect(previous.node.forkCutSeq).toBe(18)
  expect(open.node.forkCutSeq).toBe(21)
})

it('notifies the tree list only for imports that create a new tree', async () => {
  const { call, ctx, sourceSessionId, target, existing } = await sourceChat()
  const connection = ctx.get('connection')!
  const route = connection.createSharedFetchHandler('/api')
  const response = await route.fetch(new Request('http://localhost/api/learnbranch/events'), connection.browserPeer)
  const reader = response.body!.getReader()
  const next = async () => new TextDecoder().decode((await reader.read()).value)
  expect(await next()).toBe(': connected\n\n')
  const first = await call('branch/importFromChat', { sourceSessionId, target })
  expect(await next()).toContain(first.tree.id)
  expect(await next()).toContain('tree/list-changed')
  await call('branch/importFromChat', { sourceSessionId, target: existing })
  expect(await next()).toContain(existing.treeId)
  await call('tree/update', { treeId: first.tree.id, description: 'updated' })
  expect(await next()).toContain(first.tree.id)
  await reader.cancel()
})
