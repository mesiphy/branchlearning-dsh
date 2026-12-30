import { Context } from '@deepseek-ai/cordis'
import { AgentRegistry, type Agent, type CreateAgentFromDataOptions } from '@deepseek-ai/dsh-agent'
import { SESSION_DATA_SERVICE_UNAVAILABLE, type SessionForkOptions } from '@deepseek-ai/dsh-session-data'
import type { Session } from '@deepseek-ai/dsh-session'
import type { AssembleContext, PromptPresentation, PromptSection } from '@deepseek-ai/dsh-system-prompt'
import { expect, it, onTestFinished, vi } from 'vitest'
import { BranchSessionAdapter } from '../src/host/branch-session.js'
import { installPromptPolicy } from '../src/host/prompt-policy.js'
import { agentsFixture } from './agent-fixture.js'
import { temporary } from './fixtures.js'

async function setup() {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const fake = agentsFixture(ctx)
  const adapter = new BranchSessionAdapter(ctx)
  const cwd = await temporary()
  const selection = { provider: 'custom', model: 'chosen', reasoningEffort: 'high' }
  const root = await adapter.createRootSession({
    title: 'Root', initialPrompt: 'What?', cwd, agentPreset: 'study', modelSelection: selection,
  })
  const opts = {
    treeId: 'tree', parentNodeId: 'root', questionType: 'application' as const, parentSessionId: root.sessionId,
    initialPrompt: 'How?', shortTitle: 'Apply', excerpt: 'Original',
  }
  return { ctx, fake, adapter, root, opts, selection, cwd }
}

it('creates a side root, installs model selection, mounts a resolved preset and starts a user turn', async () => {
  const { fake, root, selection, cwd } = await setup()
  const opts = fake.options.get(root.sessionId)!
  expect(opts.sessionId).toMatch(/^session-/)
  expect(opts.meta).toEqual({ cwd, origin: 'side', agentPreset: 'study' })
  expect(fake.order.slice(0, 4)).toEqual(['agent/pre-step', 'mount:study', 'session/title', 'followup'])
  expect(fake.select).toHaveBeenCalledWith(selection)
  fake.current.model = 'new-default'
  expect(opts.agentOptions?.model).toBe('new-default')
  expect(fake.prompts[0]!.message).toMatchObject({
    content: [{ type: 'text', text: 'What?' }], source: { kind: 'user' },
  })
})

it('uses fallback fork seeds twice, preserves the cut, and resets the inherited control state', async () => {
  const { adapter, root, opts, fake } = await setup()
  const log = fake.logs.get(root.sessionId)!
  log.push({ type: 'todo/write', time: 5, seq: log.length, data: { todos: [{ status: 'pending' }] } })
  log.push({ type: 'turn/start', time: 6, seq: log.length, data: { turn: 2 } })
  fake.projection.plan.pending = true
  fake.projection.goal = { goal: { id: 'g', revision: 3 }, updatedAt: 99 }
  fake.order.length = 0
  const a = await adapter.forkChildSession(opts)
  expect(a.forkCutSeq).toBe(3)
  const created = fake.options.get(a.sessionId)!
  expect(created.meta).toMatchObject({ origin: 'side', parentSession: root.sessionId, agentPreset: 'study', isSeeded: true })
  expect(created.inheritedEventCount).toBe(4)
  expect(created.parentSource).toEqual({ sessionId: root.sessionId, endSeq: 4 })
  expect(created.seed?.at(-1)?.type).toBe('session/end-seed')
  expect(fake.order.slice(0, 8)).toEqual([
    'agent/pre-step', 'inbox.clear', 'session/title', 'mount:study', 'todo/write', 'plan/mode', 'goal/change', 'followup',
  ])
  expect(fake.logs.get(a.sessionId)).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'todo/write', data: { todos: [] } }),
    expect.objectContaining({ type: 'plan/mode', data: { active: false } }),
    expect.objectContaining({ type: 'goal/change', data: expect.objectContaining({
      kind: 'goal/change', operation: 'clear', cleared: { id: 'g', revision: 4 },
    }) }),
  ]))
  expect(fake.prompts.at(-1)?.message).toMatchObject({ content: [{ type: 'text', text: '> Original\n\nHow?' }] })
  fake.projection.plan.pending = false
  fake.projection.goal = null
  const b = await adapter.forkChildSession({ ...opts, parentSessionId: a.sessionId })
  expect(fake.options.get(b.sessionId)!.meta?.parentSession).toBe(a.sessionId)
  expect(fake.logs.get(b.sessionId)!.filter(e => e.type === 'goal/change')).toHaveLength(1)
  expect(fake.release).toHaveBeenCalledTimes(2)
})

it('rejects subagents and incomplete turns, closes an explicit running cut, and releases on failed commit', async () => {
  const { adapter, opts, fake, root } = await setup()
  const log = fake.logs.get(root.sessionId)!
  log.pop()
  await expect(adapter.forkChildSession(opts)).rejects.toMatchObject({ code: 'learnbranch/fork-unavailable' })
  const active = await adapter.forkChildSession({ ...opts, cutKind: 'latest-started' })
  expect(active.forkCutSeq).toBe(1)
  expect(fake.options.get(active.sessionId)?.seed?.at(-1)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'forked' } } })
  await expect(adapter.forkChildSession({ ...opts, cutKind: 'latest-started' }, async () => {
    throw new Error('disk full')
  })).rejects.toThrow('disk full')
  expect(fake.dispose).toHaveBeenCalledOnce()
  const source = fake.options.get(root.sessionId)!
  fake.options.set(root.sessionId, { ...source, meta: { origin: 'subagent' } })
  await expect(adapter.forkChildSession(opts)).rejects.toMatchObject({ code: 'learnbranch/conflict' })
  expect(fake.release).toHaveBeenCalledTimes(4)
})

it('does not mistake inherited turns for the first completed answer in a child', async () => {
  const { adapter, opts, fake } = await setup()
  const child = await adapter.forkChildSession(opts)
  fake.logs.get(child.sessionId)!.pop()
  const nested = { ...opts, parentSessionId: child.sessionId }
  await expect(adapter.forkChildSession(nested)).rejects.toMatchObject({ code: 'learnbranch/fork-unavailable' })
  const grandchild = await adapter.forkChildSession({ ...nested, cutKind: 'latest-started' })
  expect(grandchild.forkCutSeq).toBe(fake.logs.get(child.sessionId)!.length - 1)
})

it('uses the controller plan capability when present and translates unavailable cuts', async () => {
  const { ctx, adapter, opts, fake } = await setup()
  const clear = vi.fn()
  const followup = vi.fn()
  const append = vi.fn()
  const agent = { session: { append, inheritedEventCount: 8, readEvents: async () => [] }, inbox: { clear }, followup }
  const forkSession = vi.fn(async (id: string, plan: (source: object) => {
    beforePresetMount(ctx: Context, agent: Agent): void
    afterPresetMount(ctx: Context, agent: Agent): Promise<void>
  }) => {
    const hooks = plan({ header: { origin: 'side' } })
    expect(hooks).toMatchObject({ meta: { parentSession: id, origin: 'side' }, cut: { kind: 'latest-completed-turn' } })
    hooks.beforePresetMount(fake.scope, agent as unknown as Agent)
    await hooks.afterPresetMount(fake.scope, agent as unknown as Agent)
    return 'child'
  })
  ctx.provide('sessionController', { forkSession, resolveAgent: async () => ({ agent }) })
  ctx.set('agents', { get: () => undefined })
  expect(await adapter.forkChildSession(opts)).toEqual({ sessionId: 'child', forkCutSeq: 7 })
  expect(clear).toHaveBeenCalledOnce()
  expect(followup).toHaveBeenCalledOnce()
  forkSession.mockRejectedValueOnce({ code: 'session/fork-unavailable' })
  await expect(adapter.forkChildSession(opts)).rejects.toMatchObject({ code: 'learnbranch/fork-unavailable' })
})

it('scopes policy, retirement and sidechat suppression to owned sessions', async () => {
  const section = vi.fn<(s: PromptSection) => void>()
  const on = vi.fn<(_: string, handler: (assembly: PromptPresentation, ctx: AssembleContext,
    next: () => Promise<PromptPresentation>) => Promise<PromptPresentation>) => void>()
  const ctx = { systemPrompt: { section, getSectionOrder: () => 10 }, on } as unknown as Context
  installPromptPolicy(ctx, { findBySessionId: id => id === 'owned' ? { treeId: 'tree', nodeId: 'root' } : undefined })
  const spec = section.mock.calls[0]![0]
  expect(spec).toMatchObject({ name: 'learnbranch:policy', order: 12 })
  if (typeof spec.text !== 'function') throw new Error('Expected dynamic prompt')
  expect(spec.text({})).toBe('')
  for (const id of ['owned', 'ordinary']) {
    const session = { id, header: { origin: 'side' } } as unknown as Session
    const text = spec.text({ session })
    const assembly: PromptPresentation = { contexts: [], variables: {}, sections: [
      { name: spec.name, order: 12, text }, { name: 'sidechat:policy', text: 'side', replacement: 'old', order: 12 },
    ] }
    const handler = on.mock.calls[0]![1]
    await handler(assembly, { session }, async () => assembly)
    if (id === 'owned') {
      expect(text).toContain('read-only')
      expect(assembly.sections[1]).toMatchObject({ text: '', replacement: '' })
    } else {
      expect(text).toBe('')
      expect(assembly.sections[0]!.replacement).toBe(spec.retirement)
      expect(assembly.sections[1]).toMatchObject({ text: 'side', replacement: 'old' })
    }
  }
})

it('uses sessionTitle when available and propagates exact cuts without copying later entries', async () => {
  const { adapter, ctx, opts, fake, root } = await setup()
  const rename = vi.fn()
  ctx.provide('sessionTitle', { rename })
  const before = fake.options.get(root.sessionId)!
  const { SessionSeq } = await import('@deepseek-ai/dsh-session')
  const child = await adapter.forkChildSession(opts, undefined, { kind: 'exact', seq: SessionSeq(1) })
  expect(rename).toHaveBeenCalledWith(expect.objectContaining({ id: child.sessionId }), opts.shortTitle)
  expect(child.forkCutSeq).toBe(1)
  expect(fake.options.get(child.sessionId)?.parentSource).toEqual({ sessionId: before.sessionId, endSeq: 2 })
})

async function nativeFork() {
  const fixture = await setup()
  const { ctx, fake, root } = fixture
  const log = fake.logs.get(root.sessionId)!
  log.push({ seq: log.length, type: 'todo/write', data: { todos: [{ status: 'pending' }] }, time: 4 })
  log.push({ seq: log.length, type: 'turn/start', data: { turn: 2 }, time: 5 })
  const source = await fake.observeSession(root.sessionId)
  const child = {
    inheritedEventCount: 4,
    readEvents: vi.fn(async (start: number, end: number) => log.slice(start, end)),
    close: vi.fn(async () => {}),
  }
  const fork = vi.fn(async (_id: string, _opts: SessionForkOptions) => child)
  Object.assign(source.data, { fork })
  fake.observeSession.mockResolvedValueOnce(source)

  const append = vi.fn((key: string, _data: unknown) => { fake.order.push(key) })
  const followup = vi.fn(() => { fake.order.push('followup') })
  const agent = {
    session: { ...child, append }, inbox: { clear: () => fake.order.push('inbox.clear') }, followup,
  } as unknown as Agent
  const dispose = vi.fn(() => child.close())
  const createFromData = vi.fn(async (data: typeof child, options: CreateAgentFromDataOptions) => {
    // The factory owns the data throughout setup, rollback and handle disposal.
    try {
      await options.setup!(fake.scope, agent)
      return { agent, dispose }
    } catch (error) {
      await data.close()
      throw error
    }
  })
  fake.order.length = 0
  fake.create.mockClear()
  ctx.set('agents', { create: fake.create, createFromData })
  return { ...fixture, child, fork, append, followup, createFromData, dispose }
}

it('prefers the persisted fork and cleans only the inherited prefix after mounting the preset', async () => {
  const { adapter, opts, root, fake, fork, child, createFromData, append, followup } = await nativeFork()
  fake.projection.plan.active = true
  fake.projection.goal = { goal: { id: 'study', revision: 4 }, updatedAt: 5 }
  const { sessionId, forkCutSeq } = await adapter.forkChildSession(opts)
  expect(forkCutSeq).toBe(3)
  expect(fork).toHaveBeenCalledExactlyOnceWith(sessionId, {
    at: 3, meta: { origin: 'side', parentSession: root.sessionId, agentPreset: 'study' },
  })
  expect(createFromData).toHaveBeenCalledExactlyOnceWith(child, expect.objectContaining({ mode: 'create' }))
  fake.current.model = 'changed'
  expect(createFromData.mock.calls[0]![1].agentOptions!.model).toBe('changed')
  expect(child.readEvents).toHaveBeenCalledExactlyOnceWith(0, 4)
  expect(fake.order).toEqual([
    'agent/pre-step', 'inbox.clear', 'session/title', 'mount:study', 'todo/write', 'plan/mode', 'goal/change', 'followup',
  ])
  expect(append).toHaveBeenCalledWith('todo/write', { todos: [] })
  expect(append).toHaveBeenCalledWith('plan/mode', { active: false })
  expect(append).toHaveBeenCalledWith('goal/change', expect.objectContaining({
    operation: 'clear', cleared: { id: 'study', revision: 5 },
  }))
  expect(followup).toHaveBeenCalledOnce()
  expect(child.close).not.toHaveBeenCalled()
  expect(fake.create).not.toHaveBeenCalled()
  expect(fake.release).toHaveBeenCalledOnce()
})

it('falls back on unavailable Session data using the same child identity', async () => {
  const { adapter, fake, opts, fork, createFromData } = await nativeFork()
  fork.mockRejectedValueOnce({ code: SESSION_DATA_SERVICE_UNAVAILABLE })
  const child = await adapter.forkChildSession(opts)
  expect(fork.mock.calls[0]![0]).toBe(child.sessionId)
  expect(createFromData).not.toHaveBeenCalled()
  expect(fake.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    sessionId: child.sessionId, inheritedEventCount: 4,
  }))
})

it('does not acquire data until both model options and a consumer are available', async () => {
  const { ctx, adapter, opts, fake, fork } = await nativeFork()
  ctx.set('agentDefaultModel', undefined)
  await expect(adapter.forkChildSession(opts)).rejects.toMatchObject({ code: 'learnbranch/conflict' })
  expect(fork).not.toHaveBeenCalled()
  expect(fake.release).toHaveBeenCalledOnce()
})

it('uses seed creation without opening writable data if the registry lacks createFromData', async () => {
  const { ctx, adapter, fake, opts, fork } = await nativeFork()
  ctx.set('agents', { create: fake.create })
  await adapter.forkChildSession(opts)
  expect(fork).not.toHaveBeenCalled()
  expect(fake.create).toHaveBeenCalledOnce()
})

it('propagates persistence failure without a second creation attempt', async () => {
  const { adapter, fake, opts, fork, createFromData } = await nativeFork()
  const error = Object.assign(new Error('storage failure'), { code: 'EIO' })
  fork.mockRejectedValueOnce(error)
  await expect(adapter.forkChildSession(opts)).rejects.toBe(error)
  expect(createFromData).not.toHaveBeenCalled()
  expect(fake.create).not.toHaveBeenCalled()
  expect(fake.release).toHaveBeenCalledOnce()
})

it('lets the actual rc.4 registry close unconsumed data once when no factory is installed', async () => {
  const { ctx, adapter, opts, fake, child } = await nativeFork()
  const scope = new Context()
  onTestFinished(() => scope.fiber.dispose())
  const registry = new AgentRegistry(scope)
  ctx.set('agents', { create: fake.create, createFromData: registry.createFromData.bind(registry) })
  await expect(adapter.forkChildSession(opts)).rejects.toThrow('no agent factory registered')
  expect(child.close).toHaveBeenCalledOnce()
  expect(fake.create).not.toHaveBeenCalled()
  expect(fake.release).toHaveBeenCalledOnce()
})

it('never retries a createFromData failure even with the unavailable code during setup', async () => {
  const { adapter, opts, fake, child, followup, createFromData } = await nativeFork()
  const error = { code: SESSION_DATA_SERVICE_UNAVAILABLE }
  child.readEvents.mockRejectedValueOnce(error)
  await expect(adapter.forkChildSession(opts)).rejects.toBe(error)
  expect(createFromData).toHaveBeenCalledOnce()
  expect(child.close).toHaveBeenCalledOnce()
  expect(fake.create).not.toHaveBeenCalled()
  expect(followup).not.toHaveBeenCalled()
  expect(fake.release).toHaveBeenCalledOnce()
})

it('disposes the native handle on a failed tree commit without sending the first turn', async () => {
  const { adapter, opts, fake, child, dispose, followup } = await nativeFork()
  await expect(adapter.forkChildSession(opts, async () => { throw new Error('disk full') })).rejects.toThrow('disk full')
  expect(dispose).toHaveBeenCalledOnce()
  expect(child.close).toHaveBeenCalledOnce()
  expect(fake.create).not.toHaveBeenCalled()
  expect(followup).not.toHaveBeenCalled()
})
