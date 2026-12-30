import type { PropsRenderSlots, StoredEntry } from '@deepseek-ai/dsh-client-ui-slots/client'
import { act, createElement as h, type ComponentType, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, onTestFinished, vi } from 'vitest'
import { TreeStore } from '../src/client/store.js'
import { agentsFixture } from './agent-fixture.js'
import { load, require, startHost, type Client } from './fixtures.js'

function component(entry: StoredEntry, props: Record<string, unknown>) {
  return h(entry.component as ComponentType<Record<string, unknown>>, { ...entry.inject?.(), ...props })
}

export async function workspace(theme?: { active: { colorScheme: 'light' | 'dark' }; revision: number }) {
  let agents!: ReturnType<typeof agentsFixture>
  const { client, dataDir, ctx, rpc } = await startHost(scope => { agents = agentsFixture(scope) }, '')
  const core = load<typeof import('@deepseek-ai/dsh-client-ui-slots/client')>(
    '@deepseek-ai/dsh-client-ui-slots/client',
  ).factory(require)
  const { SlotRegistry } = load<typeof import('@deepseek-ai/dsh-client-ui-renderer/client')>(
    '@deepseek-ai/dsh-client-ui-renderer/client',
  ).factory(id => id === '@deepseek-ai/dsh-client-ui-slots/client' ? core : require(id))
  const { LocaleRuntime } = load<typeof import('@deepseek-ai/dsh-client-locale/client')>(
    '@deepseek-ai/dsh-client-locale/client',
  ).factory(id => id === '@deepseek-ai/dsh-client-ui-primitives/client' ? {} : require(id))
  const locale = new LocaleRuntime(client)
  locale.setLocale('zh')
  client.provide('locale', locale)
  if (theme) client.provide('theme', { getTheme: () => theme })
  const selectPanel = vi.fn()
  client.provide('layout', { selectPanel })
  const actions: string[] = []
  let opening = Promise.resolve()
  const retain = vi.fn((id: string, options: { signal: AbortSignal }) => {
    actions.push('retain:' + id)
    return {
      binding: { id }, sessionId: id, ready: opening,
      release: () => { expect(options.signal.aborted).toBe(true); actions.push('release:' + id) },
    }
  })
  client.provide('sessions', {
    retain, list: { getSnapshot: () => ({ byId: { main: { retainedBy: { mainView: 1 }, cwd: dataDir } } }) },
  })
  client.provide('uiConversation', {
    binding: ({ id }: { id: string }) => ({
      setInheritedHistoryFolded: (fold: boolean) => actions.push(`fold:${fold}:${id}`),
    }),
  })
  const slots = new SlotRegistry(client)
  type Surface = 'main' | 'shell.overlay' | 'sidebar.panellist'
    | 'conversation.chat.assistant-actions' | 'conversation.chat.selection-actions'
  slots.register({
    name: 'root',
    children: {
      'sidebar.panellist': { kind: 'list', scope: 'root' },
      'shell.overlay': { kind: 'list', scope: 'root' },
      main: { kind: 'keyed', scope: 'root' },
      'conversation.chat.assistant-actions': { kind: 'list', scope: 'session' },
      'conversation.chat.selection-actions': { kind: 'list', scope: 'session' },
    },
  }, (_props: PropsRenderSlots<Surface>) => null)
  const plugin = load<Client>('../lib/client.js').factory(require)
  const fiber = await client.plugin(plugin)
  const t = locale.bind('learnbranch')
  const main = slots.entriesOfSlot('main')[0]!
  const overlay = slots.entriesOfSlot('shell.overlay')[0]!
  expect(overlay.options.id).toBe('learnbranch.modals')
  expect(main.children?.['learnbranch.conversation']?.scope).toBe('session')
  const conversation = slots.entriesOfSlot('learnbranch.conversation')[0]!
  const store = main.inject!().store as TreeStore
  const factory = vi.fn((name: string, props: object, local: { slots: { views: ComponentType<{ renderSlot: (slot: string, view: object) => string }> } }) => {
    expect(name).toBe('conversation.content')
    expect(props).toMatchObject({ variant: 'embedded', phase: 'active', hero: false })
    return h(local.slots.views, {
      renderSlot: (slot: string, view: object) => {
        expect(view).toEqual({ view: 'chat' })
        return slot
      },
    })
  })
  const renderSlot = vi.fn((key: string) => {
    expect(key).toBe('learnbranch.conversation')
    return component(conversation, {
      useSession: () => ({ blank: false, openState: 'open' }), useConversation: () => true,
      useSessions: () => false, renderFactorySlot: factory,
    })
  })
  const SessionProvider = ({ session, children }: { session: { sessionId: string }; children: ReactNode }) =>
    h('div', { 'data-session': session.sessionId }, children)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  onTestFinished(async () => {
    await act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })
  await act(() => root.render(h('div', null, component(main, { SessionProvider, renderSlot, t }), component(overlay, { t }))))
  await act(async () => { await vi.waitFor(() => expect(store.snapshot().loading).toBe(false)) })
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => {
    const element = container.querySelector<T>(selector)
    if (!element) throw new Error('Missing ' + selector + ' in ' + container.textContent)
    return element
  }
  const click = async (selector: string) => { await act(async () => { find(selector).click() }) }
  async function submit(title: string, isBranch = false) {
    const dialog = find('dialog[data-learnbranch-root]')
    const input = (name: string) => find<HTMLInputElement>(`dialog [name="${name}"]`)
    input(isBranch ? 'shortTitle' : 'title').value = title
    input('initialPrompt').value = 'Explain ' + title
    if (!isBranch) expect(input('cwd').value).toBe(dataDir)
    await act(async () => {
      const button = dialog.querySelector<HTMLButtonElement>('button.lb-primary')!
      button.click()
      button.click()
      await vi.waitFor(() => expect(store.snapshot().modal).toBeUndefined())
    })
  }
  return {
    actions, store, agents, ctx, rpc, dataDir, retain, slots, selectPanel,
    action: (surface: 'conversation.chat.assistant-actions' | 'conversation.chat.selection-actions',
      owner: Record<string, unknown>) => component(slots.entriesOfSlot(surface)[0]!, { t, ...owner }), find, click, submit, container, fiber, client, factory,
    setOpening: (value: Promise<void>) => { opening = value },
  }
}
