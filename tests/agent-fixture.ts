import type { Context } from '@deepseek-ai/cordis'
import type { Agent, CreateAgentOptions } from '@deepseek-ai/dsh-agent'
import type { PromptSection } from '@deepseek-ai/dsh-system-prompt'
import type { Session } from '@deepseek-ai/dsh-session'
import { vi } from 'vitest'

type Event = { type: string; data: unknown; seq: number; time: number }
export function agentsFixture(ctx: Context) {
  const logs = new Map<string, Event[]>()
  const options = new Map<string, CreateAgentOptions>()
  const order: string[] = []
  const prompts: { id: string; message: unknown; policy: string }[] = []
  const inject = vi.fn((message: unknown) => { order.push('inject'); return message })
  const projection = { todos: [], plan: { active: false, pending: false }, goal: null } as {
    todos: unknown[]; plan: { active: boolean; pending: boolean }; goal: object | null
  }
  let section: PromptSection | undefined
  const policy = (id: string) => typeof section?.text === 'function'
    ? section.text({ session: { id } as Session }) : ''
  ctx.provide('systemPrompt', {
    getSectionOrder: () => 8,
    section: (value: PromptSection) => { section = value },
  })
  const current = { provider: 'provider', model: 'model' }
  ctx.provide('agentDefaultModel', { currentSelection: () => current })
  ctx.provide('agentPresets', {
    resolve: async (id?: string) => ({ id: id ?? 'default' }),
    mount: async (_scope: Context, id: string) => { order.push('mount:' + id) },
  })
  ctx.provide('sessionProjections', {
    getProjections: vi.fn(() => ({ values: projection })),
  })
  const on = vi.fn((key: string) => { order.push(key) })
  const scope = { on, get: (key: string) => ctx.get(key) } as unknown as Context
  const select = vi.fn()
  const dispose = vi.fn(async () => {})
  const create = vi.fn(async (input: CreateAgentOptions) => {
    const { sessionId: id, setup, seed } = input
    const events: Event[] = [...seed ?? []]
    const append = (type: string, data: unknown) => {
      events.push({ seq: events.length, time: Date.now(), type, data })
      order.push(type)
    }
    const agent = {
      id, session: { id, append, inheritedEventCount: input.inheritedEventCount },
      inbox: { clear: () => order.push('inbox.clear') }, model: { select },
      inject,
      followup(message: unknown) {
        order.push('followup')
        prompts.push({ id, message, policy: policy(id) })
        append('turn/start', { turn: 1 })
        append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      },
    } as unknown as Agent
    await setup?.(scope, agent)
    options.set(id, input)
    logs.set(id, events)
    return { agent, dispose }
  })
  ctx.provide('agents', { create, get: () => undefined })
  const release = vi.fn()
  const observeSession = vi.fn(async (id: string) => {
    const meta = options.get(id)?.meta
    const events = logs.get(id)!
    return {
      header: { ...meta, id },
      inheritedEventCount: options.get(id)?.inheritedEventCount ?? 0,
      cursor: events.length - 1,
      data: { readEvents: async (from: number, end: number) => events.slice(from, end) },
      projections: { values: { agentPreset: meta?.agentPreset } },
      [Symbol.dispose]: release,
    }
  })
  ctx.provide('sessionQuery', { observeSession })
  return { logs, options, order, inject, prompts, projection, policy, current, on, scope, select, dispose, create, release, observeSession }
}
