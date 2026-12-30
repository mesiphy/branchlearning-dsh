import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, onTestFinished, vi } from 'vitest'
import { workspace } from './client-workspace.js'

type UI = Awaited<ReturnType<typeof workspace>>

async function input(element: HTMLElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')!.set!.call(element, value)
    element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
}

async function key(key: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })
  await act(async () => { document.activeElement!.dispatchEvent(event) })
  return event.defaultPrevented
}

async function outside() {
  await act(async () => { document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })) })
}

async function wait(check: () => void) {
  await act(async () => { await vi.waitFor(check, { interval: 10, timeout: 2000 }) })
}

async function setup() {
  const ui = await workspace()
  await ui.store.call('config/update', { autoTitle: false })
  await ui.click('.lb-side .lb-primary')
  await ui.submit('借用检查器')
  const tree = ui.store.snapshot().tree!
  return { ...ui, tree, parent: tree.nodes[tree.rootNodeId]! }
}

async function selection(ui: UI, sessionId: string, excerpt: string, bounds?: DOMRect) {
  const bar = document.createElement('div')
  document.body.append(bar)
  const root = createRoot(bar)
  const order: string[] = []
  onTestFinished(async () => {
    await act(async () => root.unmount())
    bar.remove()
    window.getSelection()?.removeAllRanges()
  })
  await act(async () => root.render(ui.action('conversation.chat.selection-actions', {
    sessionId,
    readText: () => { order.push('read'); return excerpt },
    clearSelection: () => { order.push('clear'); window.getSelection()!.removeAllRanges() },
    dismiss: () => order.push('dismiss'),
  })))
  const trigger = bar.querySelector('button')!
  trigger.getBoundingClientRect = () => new DOMRect(35, 40, 100, 20)
  const open = async () => {
    trigger.focus()
    if (bounds) {
      const range = document.createRange()
      range.selectNodeContents(trigger)
      range.getBoundingClientRect = () => { order.push('measure'); return bounds }
      window.getSelection()!.removeAllRanges()
      window.getSelection()!.addRange(range)
    }
    await act(async () => trigger.click())
  }
  await open()
  return { trigger, open, order }
}

it('anchors at the live selection, expands the quote and submits only a noncomposing Enter to the matching node', async () => {
  const ui = await setup()
  const { find, click, container, rpc, store, agents, parent } = ui
  const calls = vi.spyOn(rpc, 'call')
  const excerpt = '可变引用\n不可变引用\n' + '证据'.repeat(45)
  const { order } = await selection(ui, parent.sessionId, excerpt, new DOMRect(124, 150, 130, 23))
  expect(order).toEqual(['read', 'measure', 'clear', 'dismiss'])
  expect(container.querySelector('dialog')).toBeNull()
  const card = find('.lb-annotate')
  expect(card.style.left).toBe('124px')
  expect(card.style.top).toBe('181px')
  expect(find('.lb-target').textContent).toContain(parent.shortTitle)
  expect(find('.lb-options').hidden).toBe(true)
  expect(find('.lb-citation span').textContent).toBe(excerpt)
  const ask = find('.lb-ask')
  expect(document.activeElement).toBe(ask)
  expect(find<HTMLButtonElement>('.lb-annotate .lb-primary').disabled).toBe(true)
  await click('.lb-citation button')
  expect(find('.lb-citation span').dataset.expanded).toBe('true')
  await click('.lb-citation button')
  expect(find('.lb-citation span').dataset.expanded).toBe('false')
  await input(ask, '为什么？')
  expect(await key('Enter', { shiftKey: true })).toBe(false)
  expect(await key('Enter', { isComposing: true })).toBe(false)
  await act(async () => { ask.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })) })
  await key('Escape')
  await key('Enter')
  expect(store.snapshot().modal?.kind).toBe('annotate')
  expect(calls).not.toHaveBeenCalled()
  await act(async () => { ask.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })) })
  expect(await key('Enter')).toBe(true)
  await wait(() => expect(store.snapshot().modal).toBeUndefined())
  const { tree, nodeId } = store.snapshot()
  expect(tree!.nodes[nodeId!]).toMatchObject({ parentId: parent.id, titleSource: 'auto', questionType: 'deepening', excerpt })
  expect(calls.mock.calls[0]![2]).toMatchObject({
    target: { kind: 'existing-tree', initialPrompt: '为什么？', parentNodeId: parent.id },
  })
  expect(JSON.stringify(calls.mock.calls[0]![2])).not.toMatch(/shortTitle|questionType/)
  expect(agents.prompts.at(-1)?.message).toMatchObject({
    content: [{ text: '> ' + excerpt.replaceAll('\n', '\n> ') + '\n\n为什么？' }],
  })
})

it('falls back to the trigger, traps Tab, restores focus, handles outside clicks and reclamps on resize', async () => {
  const ui = await setup()
  const { find, store } = ui
  const { trigger, open } = await selection(ui, ui.parent.sessionId, 'Short')
  const card = find('.lb-annotate')
  expect(card.style.top).toBe('68px')
  expect(card.style.left).toBe('35px')
  const ask = find('.lb-ask')
  await input(ask, 'Question?')
  expect(await key('Tab', { shiftKey: true })).toBe(true)
  expect(document.activeElement).toBe(find('.lb-annotate .lb-primary'))
  expect(await key('Tab')).toBe(true)
  expect(document.activeElement).toBe(ask)
  card.getBoundingClientRect = () => new DOMRect(0, 0, 350, 200)
  vi.stubGlobal('innerWidth', 390)
  vi.stubGlobal('innerHeight', 760)
  window.dispatchEvent(new Event('resize'))
  expect([card.style.left, card.style.top]).toEqual(['20px', '280px'])
  await key('Escape')
  expect(document.activeElement).toBe(trigger)
  expect(store.snapshot().modal).toBeUndefined()
  await open()
  await outside()
  expect(store.snapshot().modal).toBeUndefined()
})

it('flips above a bottom-right range, locks while pending, and preserves focus and text on retry', async () => {
  const ui = await setup()
  const { store, find, rpc } = ui
  await selection(ui, ui.parent.sessionId, 'Short', new DOMRect(window.innerWidth - 50, window.innerHeight - 60, 38, 18))
  const card = find('.lb-annotate')
  card.getBoundingClientRect = () => new DOMRect(0, 0, 432, 202)
  window.dispatchEvent(new Event('resize'))
  expect(card.style.left).toBe((window.innerWidth - 444) + 'px')
  expect(card.style.top).toBe((window.innerHeight - 270) + 'px')
  let fail!: () => void
  const calls = vi.spyOn(rpc, 'call').mockImplementationOnce(() => new Promise(resolve => {
    fail = () => resolve({ ok: false, error: { code: 'offline', message: 'offline', details: {} } })
  }))
  await input(find('.lb-ask'), 'Try again')
  await key('Enter', { metaKey: true })
  await outside()
  await key('Escape')
  expect(store.snapshot().modal?.kind).toBe('annotate')
  expect(find<HTMLButtonElement>('.lb-annotate .lb-primary').disabled).toBe(true)
  expect(calls).toHaveBeenCalledOnce()
  await act(async () => fail())
  expect(find('[role=alert]').textContent).toContain('offline')
  expect(find<HTMLTextAreaElement>('.lb-ask').value).toBe('Try again')
  expect(document.activeElement).toBe(find('.lb-ask'))
  await ui.click('.lb-annotate .lb-primary')
  await wait(() => expect(store.snapshot().modal).toBeUndefined())
})

it('lets an ordinary selection switch from a new tree to an existing parent and submit explicit advanced fields', async () => {
  const ui = await setup()
  const { store, agents, dataDir, find, click, selectPanel, parent } = ui
  const id = brandString<SessionId>('ordinary')
  agents.options.set(id, { sessionId: id, meta: { cwd: dataDir } })
  agents.logs.set(id, agents.logs.get(parent.sessionId)!)
  await selection(ui, id, 'Ordinary')
  await input(find('.lb-ask'), 'A question')
  expect(find<HTMLButtonElement>('.lb-annotate .lb-primary').disabled).toBe(false)
  expect(find('.lb-target').textContent).toContain('新建学习树')
  await click('.lb-target')
  expect(find('.lb-options').hidden).toBe(false)
  expect(find<HTMLSelectElement>('[name=parentNodeId]').value).toBe(parent.id)
  await input(find('[name=shortTitle]'), 'Explicit')
  await input(find('[name=questionType]'), 'challenge')
  await input(find('[name=cutKind]'), 'latest-started')
  await click('.lb-options-toggle')
  await click('.lb-annotate .lb-primary')
  await wait(() => expect(store.snapshot().modal).toBeUndefined())
  const { tree, nodeId } = store.snapshot()
  expect(tree!.nodes[nodeId!]).toMatchObject({ parentId: parent.id, shortTitle: 'Explicit', titleSource: 'user', questionType: 'challenge' })
  expect(agents.options.get(tree!.nodes[nodeId!]!.sessionId)?.meta?.parentSession).toBe(id)
  expect(selectPanel).toHaveBeenCalledExactlyOnceWith('learnbranch')
})

it.each(['tree', 'branch'])('creates a %s with just a first question and the keyboard shortcut', async kind => {
  const { store, click, rpc, find } = await setup()
  const calls = vi.spyOn(rpc, 'call')
  await click(kind === 'tree' ? '.lb-side .lb-primary' : '.lb-context .lb-primary')
  const first = find('dialog [name=initialPrompt]')
  expect(document.activeElement).toBe(first)
  expect(find<HTMLDetailsElement>('.lb-more').open).toBe(false)
  await input(first, '请帮我解释一下共享可变性')
  await key('Enter', { metaKey: true, isComposing: true })
  expect(calls).not.toHaveBeenCalled()
  await key('Enter', kind === 'tree' ? { ctrlKey: true } : { metaKey: true })
  await wait(() => expect(store.snapshot().modal).toBeUndefined())
  const { tree, nodeId } = store.snapshot()
  expect(tree!.nodes[nodeId!]).toMatchObject({
    shortTitle: '共享可变性', titleSource: 'auto', questionType: kind === 'tree' ? 'root' : 'deepening',
  })
  expect(Object.keys(calls.mock.calls[0]![2] as object)).not.toContain(kind === 'tree' ? 'title' : 'shortTitle')
})

it.each([true, false])('preserves a focused title through a real bundle SSE refresh (changed=%s)', async changed => {
  const source = new EventTarget()
  vi.stubGlobal('EventSource', class {
    addEventListener = source.addEventListener.bind(source)
    close() {}
  })
  const { store, ctx, find, click, container } = await workspace()
  let finish!: () => void
  const gate = new Promise<void>(resolve => { finish = resolve })
  ctx.provide('llm', {
    async *stream() {
      await gate
      yield { type: 'text-delta', text: '{"treeTitle":"Generated","shortTitle":"New label"}' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  await click('.lb-side .lb-primary')
  await input(find('dialog textarea'), 'My original placeholder')
  await click('dialog .lb-primary')
  await wait(() => expect(store.snapshot().tree).toBeDefined())
  const treeId = store.snapshot().treeId!
  await click('.lb-toggle-right')
  for (const scope of ['.lb-brand', '.lb-tree-picker .lb-side', '.lb-node-index', '.lb-context', '.lb-graph']) {
    expect(container.querySelector(scope + ' [data-title-pending=true]')).toBeTruthy()
  }
  const title = find<HTMLInputElement>('.lb-meta input')
  await act(async () => title.focus())
  if (changed) await input(title, 'Keep editing')
  finish()
  await vi.waitFor(async () => expect((await store.call('tree/get', { treeId })).tree.titleSource).toBe('auto'))
  source.dispatchEvent(new MessageEvent('learnbranch', {
    data: JSON.stringify({ type: 'tree/updated', treeId, updatedAt: new Date().toISOString() }),
  }))
  await wait(() => expect(store.snapshot().tree?.title).toBe('Generated'))
  expect(container.querySelectorAll('[data-title-pending=true]')).toHaveLength(0)
  expect(document.activeElement).toBe(title)
  expect(title.value).toBe(changed ? 'Keep editing' : 'My original placeholder')
  await act(async () => title.blur())
  await wait(() => expect(store.snapshot().tree?.nodes[store.snapshot().nodeId!]?.titleSource).toBe(changed ? 'user' : 'auto'))
  expect(title.value).toBe(changed ? 'Keep editing' : 'New label')
})

it.each([false, true])('queues a quick Enter behind session discovery without overriding a manual target (manual=%s)', async manual => {
  const ui = await setup()
  const { click, submit, find, rpc, store, parent } = ui
  await click('.lb-side .lb-primary')
  await submit('Second')
  const current = store.snapshot().nodeId!
  const transport = rpc.call.bind(rpc)
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const calls = vi.spyOn(rpc, 'call').mockImplementationOnce(async (...args) => {
    const result = await transport(...args)
    await gate
    return result
  })
  await selection(ui, parent.sessionId, 'Quoted')
  if (manual) await click('.lb-target')
  const ask = find('.lb-ask')
  await act(async () => ask.focus())
  await input(ask, 'Why?')
  await key('Enter', { ctrlKey: true })
  if (!manual) {
    expect(calls).toHaveBeenCalledTimes(1)
    expect(find('.lb-annotate .lb-primary').textContent).toContain('创建中')
  }
  release()
  await wait(() => expect(store.snapshot().modal).toBeUndefined())
  const { tree, nodeId } = store.snapshot()
  expect(tree!.nodes[nodeId!]?.parentId).toBe(manual ? current : parent.id)
  expect(calls.mock.calls.filter(([, endpoint]) => endpoint === 'branch/importFromChat')).toHaveLength(1)
})

it.each(['tree/list', 'tree/get'])('retries failed %s discovery on Enter and imports exactly once to the source parent', async endpoint => {
  const ui = await setup()
  const { click, submit, find, rpc, store, parent } = ui
  await click('.lb-side .lb-primary')
  await submit('Another tree')
  const transport = rpc.call.bind(rpc)
  let fail = true
  const calls = vi.spyOn(rpc, 'call').mockImplementation(async (...args) => {
    if (args[1] === endpoint && fail) {
      fail = false
      return { ok: false, error: { code: 'offline', message: 'discovery failed', details: {} } }
    }
    return transport(...args)
  })
  await selection(ui, parent.sessionId, 'Quoted')
  await act(async () => { await calls.mock.results[0]!.value })
  expect(find('.lb-annotate [role=alert]').textContent).toContain('discovery failed')
  const ask = find('.lb-ask')
  expect(document.activeElement).toBe(ask)
  await input(ask, 'Why?')
  await act(async () => {
    ask.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    ask.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  expect(calls.mock.calls.filter(([, name]) => name === 'tree/list')).toHaveLength(2)
  await wait(() => expect(store.snapshot().modal).toBeUndefined())
  const imports = calls.mock.calls.filter(([, name]) => name === 'branch/importFromChat')
  expect(imports).toHaveLength(1)
  expect(imports[0]![2]).toMatchObject({
    target: { kind: 'existing-tree', treeId: parent.treeId, parentNodeId: parent.id, initialPrompt: 'Why?' },
  })
  const { trees, tree, nodeId } = store.snapshot()
  expect(trees).toHaveLength(2)
  expect(tree!.nodes[nodeId!]?.parentId).toBe(parent.id)
})

it('keeps the text on repeated discovery failures and respects an explicit destination after failure', async () => {
  const ui = await setup()
  const { click, submit, find, rpc, store, parent } = ui
  await click('.lb-side .lb-primary')
  await submit('Manual target')
  const manual = store.snapshot().nodeId
  const transport = rpc.call.bind(rpc)
  let attempts = 0
  const calls = vi.spyOn(rpc, 'call').mockImplementation(async (...args) => args[1] === 'tree/list'
    ? { ok: false, error: { code: 'offline', message: 'failure ' + ++attempts, details: {} } }
    : transport(...args))
  await selection(ui, parent.sessionId, 'Quoted')
  expect(find('.lb-annotate [role=alert]').textContent).toContain('failure 1')
  await input(find('.lb-ask'), 'Do not lose this')
  await key('Enter')
  expect(find('.lb-annotate [role=alert]').textContent).toContain('failure 2')
  expect(find<HTMLTextAreaElement>('.lb-ask').value).toBe('Do not lose this')
  expect(calls.mock.calls.map(([, name]) => name)).toEqual(['tree/list', 'tree/list'])
  await click('.lb-target')
  await act(async () => find('.lb-ask').focus())
  await key('Enter')
  await wait(() => expect(store.snapshot().modal).toBeUndefined())
  const { tree, nodeId, trees } = store.snapshot()
  expect(tree!.nodes[nodeId!]?.parentId).toBe(manual)
  expect(trees).toHaveLength(2)
  expect(attempts).toBe(2)
})
