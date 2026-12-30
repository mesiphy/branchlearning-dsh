import cytoscape, { type Core, type CytoscapeOptions } from 'cytoscape'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, onTestFinished, vi } from 'vitest'
import { workspace } from './client-workspace.js'
import { GraphNavigator } from '../src/client/components/GraphNavigator.js'
import { layout } from '../src/client/graph/layout.js'
import { TreeStore } from '../src/client/store.js'
import { createClient } from '../src/client/rpc-client.js'
import type { LearningNode, LearningTree } from '../src/shared/types.js'

function sampleTree(): LearningTree {
  const stamp = { createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }
  function node(id: string, parentId: string | null): LearningNode {
    return {
      ...stamp, id, treeId: 't', sessionId: 's-' + id, parentId, initialPrompt: id, shortTitle: id,
      learningStatus: 'exploring', questionType: parentId ? 'deepening' : 'root', reviewStatus: 'exploring',
    }
  }
  return {
    ...stamp, schemaVersion: 2, rootNodeId: 'r', title: 'T', id: 't', cwd: '/example', status: 'active', vaultFolderName: 'T',
    nodes: {
      r: node('r', null), a: node('a', 'r'), b: node('b', 'r'), c: node('c', 'a'),
      d: node('d', 'a'), e: node('e', 'b'), f: node('f', 'd'),
    },
  }
}

it('lays out each depth without overlap and independently of record insertion order', () => {
  const tree = sampleTree()
  const points = layout(tree)
  expect(layout({ ...tree, nodes: Object.fromEntries(Object.entries(tree.nodes).reverse()) })).toEqual(points)
  expect(points.get('r')).toEqual({ x: 0, y: 0 })
  for (const [id, point] of points) {
    const parent = tree.nodes[id]!.parentId
    if (parent) expect(point.y).toBeGreaterThan(points.get(parent)!.y)
    for (const [other, position] of points) {
      if (id !== other && point.y === position.y) expect(Math.abs(point.x - position.x)).toBeGreaterThanOrEqual(100)
    }
  }
})

it('debounces valid SSE events and closes the source and queued reads on disposal', async () => {
  vi.useFakeTimers()
  try {
    const sources: Source[] = []
    class Source extends EventTarget {
      close = vi.fn()
      onopen?: () => void
      constructor(readonly path: string) {
        super()
        sources.push(this)
      }
    }
    vi.stubGlobal('EventSource', Source)
    const transport = vi.fn(async () => ({ ok: true as const, value: { trees: [] } }))
    const store = new TreeStore(createClient({ call: transport }))
    const close = store.connect()
    const source = sources[0]!
    expect(source.path).toBe('/api/learnbranch/events')
    source.onopen?.()
    expect(store.snapshot().connection).toBe('online')
    const notify = () => source.dispatchEvent(new MessageEvent('learnbranch', {
      data: JSON.stringify({ type: 'tree/list-changed', updatedAt: new Date().toISOString() }),
    }))
    notify()
    notify()
    await vi.advanceTimersByTimeAsync(120)
    expect(transport).toHaveBeenCalledTimes(2)
    source.dispatchEvent(new MessageEvent('learnbranch', {
      data: JSON.stringify({ type: 'node/outdated', treeId: 't', nodeId: 'n', updatedAt: new Date().toISOString() }),
    }))
    await vi.advanceTimersByTimeAsync(120)
    expect(transport).toHaveBeenCalledTimes(3)
    notify()
    close()
    await vi.advanceTimersByTimeAsync(120)
    expect(transport).toHaveBeenCalledTimes(3)
    expect(source.close).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

it('creates both levels from the built bundle, embeds DSH chat and cleans folds before release', async () => {
  const ui = await workspace()
  const { click, find, submit, actions, store, retain, fiber, slots, client } = ui
  expect(find('.lb-columns').children).toHaveLength(2)
  expect(ui.container.querySelector('.lb-graph')).toBeNull()
  await click('.lb-side .lb-primary')
  await act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
  expect(ui.container.querySelector('dialog')).toBeNull()
  await click('.lb-side .lb-primary')
  await submit('Origins')
  const root = store.snapshot().tree!
  const rootId = root.rootNodeId
  const parent = root.nodes[rootId]!.sessionId
  expect(find('.lb-chat').textContent).toBe('conversation.session')
  expect(find('[data-session]').dataset.session).toBe(parent)
  expect(actions).toEqual(['retain:' + parent])
  expect(retain).toHaveBeenCalledWith(parent, expect.objectContaining({
    source: 'learnbranch', facets: { conversation: true }, signal: expect.any(AbortSignal),
  }))
  await click('.lb-context .lb-primary')
  await submit('Lifetimes', true)
  const childId = store.snapshot().nodeId!
  const child = store.snapshot().tree!.nodes[childId]!.sessionId
  expect(Object.keys(store.snapshot().tree!.nodes)).toHaveLength(2)
  expect(actions.slice(-3)).toEqual(['release:' + parent, 'retain:' + child, 'fold:true:' + child])
  expect(find('[data-session]').dataset.session).toBe(child)
  await click(`[data-node="${rootId}"]`)
  expect(actions.slice(-3)).toEqual(['fold:false:' + child, 'release:' + child, 'retain:' + parent])
  await click(`[data-node="${childId}"]`)
  await act(async () => {
    client.emit('connection/reset')
    expect(store.snapshot().loading).toBe(true)
    await vi.waitFor(() => expect(store.snapshot().loading).toBe(false))
  })
  expect(store.snapshot().nodeId).toBe(childId)
  expect(retain).toHaveBeenCalledTimes(4)
  await act(async () => { await fiber.dispose() })
  expect(actions.slice(-2)).toEqual(['fold:false:' + child, 'release:' + child])
  expect(slots.entriesOfSlot('shell.overlay')).toEqual([])
  expect(slots.entriesOfSlot('learnbranch.conversation')).toEqual([])
})

it('ignores stale readiness, unwinds a failed child, and retries without double release', async () => {
  const { click, find, submit, store, actions, setOpening } = await workspace()
  await click('.lb-side .lb-primary')
  await submit('Topic')
  const tree = store.snapshot().tree!
  const root = tree.nodes[tree.rootNodeId]!.sessionId
  let resolve!: () => void
  setOpening(new Promise<void>(done => { resolve = done }))
  await click('.lb-context .lb-primary')
  await submit('Child', true)
  const id = store.snapshot().nodeId!
  const child = store.snapshot().tree!.nodes[id]!.sessionId
  setOpening(Promise.resolve())
  await click(`[data-node="${tree.rootNodeId}"]`)
  await act(async () => { resolve() })
  expect(find('[data-session]').dataset.session).toBe(root)
  expect(actions.slice(-3)).toEqual(['fold:false:' + child, 'release:' + child, 'retain:' + root])
  let reject!: (e: Error) => void
  setOpening(new Promise<void>((_, fail) => { reject = fail }))
  await click(`[data-node="${id}"]`)
  await act(async () => { reject(new Error('loading error')) })
  expect(find('.lb-main [role=alert]').textContent).toContain('loading error')
  expect(actions.slice(-2)).toEqual(['fold:false:' + child, 'release:' + child])
  setOpening(Promise.resolve())
  await click('.lb-main [role=alert] button')
  expect(find('[data-session]').dataset.session).toBe(child)
  expect(actions.filter(action => action === 'release:' + child)).toHaveLength(2)
})

it('edits metadata, switches focus and review, and displays failed submissions inline', async () => {
  const { click, find, submit, store, container } = await workspace()
  await click('.lb-side .lb-primary')
  await submit('Topic')
  const root = store.snapshot().tree!.rootNodeId
  const title = find<HTMLInputElement>('.lb-meta input')
  const status = find<HTMLSelectElement>('.lb-meta select')
  await act(async () => {
    title.focus()
    title.value = 'Updated'
    title.blur()
    status.value = 'understood'
    status.dispatchEvent(new Event('change', { bubbles: true }))
    await vi.waitFor(() => expect(store.snapshot().tree!.nodes[root]).toMatchObject({
      shortTitle: 'Updated', learningStatus: 'understood',
    }))
  })
  await click('.lb-change-mode')
  await act(async () => {
    await vi.waitFor(() => expect(store.review(store.snapshot().tree!.nodes[root]!).snapshot().loaded).toBe(true))
  })
  expect(find('.lb-note-paper').textContent).toContain('确认入库')
  expect(find('.lb-modes button[aria-pressed=true]').textContent).toBe('知识笔记')
  await click('.lb-modes button:nth-child(3)')
  expect(find('.lb-chat').textContent).toContain('conversation.session')
  await click('.lb-focus-mode')
  expect(find('.lb-columns').children).toHaveLength(1)
  await click('.lb-focus-mode')
  expect(find('.lb-columns').children).toHaveLength(2)
  await click('.lb-toggle-right')
  expect(find('.lb-columns').children).toHaveLength(3)

  await store.call('config/update', { maxNodesPerTree: 1 })
  await click('.lb-graph > .lb-btn')
  find<HTMLInputElement>('dialog [name=shortTitle]').value = 'Test'
  find<HTMLTextAreaElement>('dialog [name=initialPrompt]').value = 'Why?'
  const attempt = vi.spyOn(store, 'createBranch')
  await act(async () => {
    find('dialog button.lb-primary').click()
    await expect(attempt.mock.results[0]!.value).rejects.toThrow('learnbranch/limit-exceeded')
  })
  expect(find<HTMLButtonElement>('dialog button.lb-primary').disabled).toBe(false)
  expect(find('dialog [role=alert]').textContent).toContain('learnbranch/limit-exceeded')
  expect(store.snapshot().nodeId).toBe(root)
  await click('dialog button[type=button]')
  expect(container.querySelector('dialog')).toBeNull()
})

// Only replace the canvas renderer. Collections, updates, viewport and events
// use Cytoscape's actual core. The built-bundle tests above exercise the fallback.
vi.mock('cytoscape', async importOriginal => {
  const { default: create } = await importOriginal<{ default: typeof cytoscape }>()
  return {
    default: vi.fn((options: CytoscapeOptions) => create({ ...options, container: undefined, headless: true, styleEnabled: true })),
  }
})

it('preserves the graph and viewport on taps and same-size tree refreshes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('CanvasRenderingContext2D', class {})
  let resize!: () => void
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback }
    observe() {}
    disconnect() {}
  })
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  onTestFinished(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })
  const store = new TreeStore(async () => { throw new Error('No RPC expected') })
  const tree = sampleTree()
  store.set({ tree, treeId: tree.id, nodeId: tree.rootNodeId })
  await act(async () => root.render(h(GraphNavigator, { store, t: key => key })))
  const create = vi.mocked(cytoscape)
  expect(create).toHaveBeenCalledOnce()
  const cy: Core = create.mock.results[0]!.value
  const fit = vi.spyOn(cy, 'fit')
  const reconcile = vi.spyOn(cy, 'json')
  const pan = { x: 117, y: -43 }
  const zoom = 1.27
  cy.viewport({ pan, zoom })
  const checkView = () => {
    expect(create).toHaveBeenCalledOnce()
    expect(cy.destroyed()).toBe(false)
    expect(cy.zoom()).toBe(zoom)
    expect(cy.pan()).toEqual(pan)
    expect(fit).not.toHaveBeenCalled()
  }
  const canvas = container.querySelector<HTMLElement>('.lb-canvas')!
  for (const [scheme, mode, revision, accent] of [
    ['dark', 'host', 1, '#abcdef'],
    ['dark', 'watercolor', 1, '#123abc'],
    ['light', 'watercolor', 2, '#224488'],
    ['light', 'watercolor', 3, '#335577'],
  ] as const) {
    canvas.style.setProperty('--lb-accent', accent)
    await act(async () => store.setTheme({ scheme, mode, revision }))
    const channels = accent.slice(1).match(/../g)!.map(hex => parseInt(hex, 16))
    for (const property of ['border-color', 'color', 'underlay-color']) {
      expect(cy.$id('r').style(property)).toBe(`rgb(${channels.join(',')})`)
    }
    checkView()
  }
  const tap = async (id: string) => {
    await act(async () => { cy.$id(id).emit('tap') })
    expect(store.snapshot().nodeId).toBe(id)
    expect(cy.nodes('.current').map(n => n.id())).toEqual([id])
  }
  await tap('f')
  expect(cy.nodes('.path').map(n => n.id()).sort()).toEqual(['a', 'd', 'f', 'r'])
  expect(cy.edges('.path').map(e => e.target().id()).sort()).toEqual(['a', 'd', 'f'])
  checkView()
  await tap('b')
  expect(cy.nodes('.path').map(n => n.id()).sort()).toEqual(['b', 'r'])
  expect(cy.edges('.path').map(e => e.target().id())).toEqual(['b'])
  expect(reconcile).not.toHaveBeenCalled()
  checkView()

  const pending = { ...tree.nodes.b!, titleSource: 'auto-pending' as const }
  await act(async () => store.set({ tree: { ...tree, nodes: { ...tree.nodes, b: pending } } }))
  expect(cy.$id('b').style('border-style')).toBe('dashed')
  expect(cy.$id('b').hasClass('title-pending')).toBe(true)
  checkView()
  const nodes = { ...tree.nodes, b: { ...pending, titleSource: 'auto' as const, shortTitle: 'Edited', learningStatus: 'understood' as const } }
  await act(async () => store.set({ tree: { ...tree, nodes } }))
  expect(cy.$id('b').hasClass('title-pending')).toBe(false)
  expect(cy.$id('b').data('label')).toBe('• Edited')
  expect(cy.$id('b').hasClass('understood')).toBe(true)
  expect(cy.$id('b').hasClass('current')).toBe(true)
  resize()
  checkView()
  await tap('d')
  checkView()

  const added = { ...tree.nodes.b!, id: 'g', parentId: 'd', sessionId: 's-g' }
  await act(async () => store.set({ tree: { ...tree, nodes: { ...nodes, g: added } } }))
  expect(fit).toHaveBeenCalledOnce()
  expect(cy.$id('g').position('y')).toBeGreaterThan(cy.$id('d').position('y'))
  await tap('g')
  expect(fit).toHaveBeenCalledOnce()
  expect(create).toHaveBeenCalledOnce()
  await act(async () => store.set({ tree: { ...tree, id: 'second' }, treeId: 'second', nodeId: 'r' }))
  expect(cy.destroyed()).toBe(true)
  expect(create).toHaveBeenCalledTimes(2)
})
