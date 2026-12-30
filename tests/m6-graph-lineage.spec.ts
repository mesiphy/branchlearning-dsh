import cytoscape, { type Core, type CytoscapeOptions } from 'cytoscape'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, onTestFinished, vi } from 'vitest'
import { GraphNavigator } from '../src/client/components/GraphNavigator.js'
import { NODE_HEIGHT, NODE_WIDTH, edgeCurve, layout, type Orientation } from '../src/client/graph/layout.js'
import { zh, type WidgetProps } from '../src/client/locales.js'
import { TreeStore } from '../src/client/store.js'
import type { LearningNode, LearningTree } from '../src/shared/types.js'

const stamp = '2026-12-20T12:00:00Z'
const longTitle = 'Why does borrowing a mutable reference prevent a shared one?'
function node(id: string, parentId: string | null, changes: Partial<LearningNode> = {}): LearningNode {
  return {
    id, treeId: 'tree', parentId, shortTitle: id, initialPrompt: id, sessionId: 'session-' + id,
    questionType: parentId ? 'application' : 'root', reviewStatus: 'exploring', learningStatus: 'exploring',
    createdAt: stamp, updatedAt: stamp, ...changes,
  }
}
const tree: LearningTree = {
  id: 'tree', schemaVersion: 2, rootNodeId: 'root', title: 'Tree', cwd: '/example', vaultFolderName: 'Tree',
  status: 'active', createdAt: stamp, updatedAt: stamp,
  nodes: {
    root: node('root', null, {
      reviewStatus: 'confirmed',
      confirmedNote: { revision: 3, fileName: 'r.md', contentSha256: 'a'.repeat(64), confirmedAt: stamp, lastSyncedTurn: 1 },
    }),
    a: node('a', 'root', { reviewStatus: 'outdated' }),
    b: node('b', 'root', { reviewStatus: 'draft_ready', learningStatus: 'uncertain', titleSource: 'auto-pending' }),
    c: node('c', 'root', { reviewStatus: 'confirmed', learningStatus: 'understood' }),
    leaf: node('leaf', 'a', { shortTitle: longTitle }),
  },
}

it.each(['vertical', 'horizontal'] as const)('spaces %s cards and projects both signed bends onto the channel midpoint', direction => {
  const vertical = direction === 'vertical'
  const points = layout(tree, direction)
  expect([NODE_WIDTH, NODE_HEIGHT]).toEqual([148, 36])
  expect(points.get('root')).toEqual({ x: 0, y: 0 })
  expect(points.get('a')).toEqual(vertical ? { x: -172, y: 88 } : { x: 204, y: -62 })
  expect(points.get('c')).toEqual(vertical ? { x: 172, y: 88 } : { x: 204, y: 62 })
  for (const [id, a] of points) {
    for (const [other, b] of points) {
      if (id === other) continue
      expect(Math.abs(a.x - b.x) >= NODE_WIDTH || Math.abs(a.y - b.y) >= NODE_HEIGHT).toBe(true)
    }
  }
  for (const end of ['a', 'c']) {
    const from = points.get('root')!
    const to = points.get(end)!
    const { weights, distances } = edgeCurve(from, to, direction)
    const sx = from.x + (vertical ? 0 : 74)
    const sy = from.y + (vertical ? 18 : 0)
    const tx = to.x - (vertical ? 0 : 74)
    const ty = to.y - (vertical ? 18 : 0)
    const dx = tx - sx
    const dy = ty - sy
    const length = Math.hypot(dx, dy)
    expect(weights).toHaveLength(2)
    expect(distances).toHaveLength(2)
    weights.forEach((weight, i) => {
      const x = sx + weight * dx - distances[i]! * dy / length
      const y = sy + weight * dy + distances[i]! * dx / length
      expect(x).toBeCloseTo(vertical ? (i ? tx : sx) : (sx + tx) / 2, 10)
      expect(y).toBeCloseTo(vertical ? (sy + ty) / 2 : (i ? ty : sy), 10)
    })
  }
  expect(edgeCurve(points.get('a')!, points.get('leaf')!, direction)).toEqual({ weights: [0.5], distances: [0] })
  expect(edgeCurve(points.get('root')!, vertical ? { x: 0.5, y: 36 } : { x: 148, y: 0.5 }, direction))
    .toEqual({ weights: [0.5], distances: [0] })
})

// Keep the actual 3.35.1 parser, core, class selectors and viewport. Only the renderer is headless.
vi.mock('cytoscape', async importOriginal => {
  const { default: create } = await importOriginal<{ default: typeof cytoscape }>()
  return {
    default: vi.fn((options: CytoscapeOptions) => create({ ...options, container: undefined, headless: true, styleEnabled: true })),
  }
})

async function mount(canvas = true) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('CanvasRenderingContext2D', canvas ? class {} : undefined)
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  const create = vi.mocked(cytoscape).mockClear()
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  onTestFinished(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })
  const store = new TreeStore(async () => { throw new Error('No RPC expected') })
  store.set({ tree, treeId: tree.id, nodeId: 'leaf' })
  const t: WidgetProps['t'] = (key, params) => zh[key as keyof typeof zh].replace('{count}', String(params?.count))
  const render = async (orientation?: Orientation, hits: string[] = [], ids = Object.keys(tree.nodes)) => {
    const full = orientation && { orientation, matches: new Set(hits), visible: new Set(ids) }
    await act(async () => root.render(h(GraphNavigator, { store, t, full })))
  }
  const find = (selector: string) => container.querySelector<HTMLElement>(selector)!
  const click = async (selector: string) => { await act(async () => find(selector).click()) }
  const entries = () => [...container.querySelectorAll<HTMLElement>('[data-node]')].map(el => el.dataset.node)
  return { create, store, render, find, click, entries, core: (): Core => create.mock.results[0]!.value }
}

it('renders only the selected lineage and changes three steps to two without rebuilding or fitting', async () => {
  const { create, core, store, render, find, click, entries } = await mount()
  await render()
  const cy = core()
  expect(find('.lb-graph-head span').textContent).toBe('5')
  expect(find('.lb-map-list')).toBeNull()
  expect(find('ol.lb-lineage').getAttribute('aria-label')).toBe('上游脉络')
  expect(find('.lb-lineage-head strong').textContent).toBe('上游脉络 · 3 级')
  expect(entries()).toEqual(['root', 'a', 'leaf'])
  expect(find('[data-node=root] small').textContent).toBe('已确认 · v3')
  expect(find('[data-node=a] small').textContent).toBe('待更新')
  expect(find('[aria-current=step]').title).toContain(longTitle)
  expect(find('[aria-current=step]').dataset.node).toBe('leaf')
  expect(cy.nodes('.dim').map(n => n.id()).sort()).toEqual(['b', 'c'])
  expect(cy.$id('b').style('opacity')).toBe('0.72')
  expect(cy.nodes('.current').map(n => n.id())).toEqual(['leaf'])
  expect(cy.edges('.path').map(e => e.target().id()).sort()).toEqual(['a', 'leaf'])
  expect(cy.$id('leaf').style('underlay-opacity')).toBe('0.18')
  expect(cy.$id('leaf').style('underlay-corner-radius')).toBe('12px')
  expect(cy.$id('leaf').style('underlay-shape')).toBe('round-rectangle')
  for (const [id, label] of Object.entries({ root: '◆ root', a: '● a', b: '◈ b', c: '✓ c', leaf: '• ' + longTitle })) {
    const card = cy.$id(id)
    expect(card.data('label')).toBe(label)
    expect([card.outerWidth(), card.outerHeight()]).toEqual([148, 36])
    expect(card.style('shape')).toBe('round-rectangle')
    expect(card.style('corner-radius')).toBe('9px')
    expect(card.style('text-valign')).toBe('center')
    expect(card.style('text-halign')).toBe('center')
    expect(card.style('text-wrap')).toBe('ellipsis')
    expect(card.style('text-max-width')).toBe('126px')
    expect(card.style('text-background-opacity')).toBe('0')
  }
  cy.$id('leaf').emit('mouseover')
  expect(find('.lb-canvas').title).toBe(longTitle)
  cy.$id('leaf').emit('mouseout')
  expect(find('.lb-canvas').title).toBe('')
  const edge = cy.$id('edge:a')
  expect(edge.style('curve-style')).toBe('unbundled-bezier')
  expect(edge.style('edge-distances')).toBe('endpoints')
  expect(edge.style('source-endpoint')).toBe('0% 50%')
  expect(edge.style('target-endpoint')).toBe('0% -50%')
  expect(edge.style('target-arrow-shape')).toBe('triangle')
  expect(edge.style('width')).toBe('2.2px')
  expect(cy.$id('edge:c').style('width')).toBe('1.35px')
  const curve = edgeCurve(cy.$id('root').position(), cy.$id('a').position(), 'vertical')
  expect(edge.data('cpw')).toEqual(curve.weights)
  expect(edge.data('cpd')).toEqual(curve.distances)
  expect(edge.style('control-point-weights')).toBe(curve.weights.join(' '))
  expect(edge.style('control-point-distances')).toBe(curve.distances.map(d => d + 'px').join(' '))
  const fit = vi.spyOn(cy, 'fit')
  const json = vi.spyOn(cy, 'json')
  const pan = { x: 32, y: 41 }
  cy.viewport({ zoom: 1, pan })
  await click('.lb-lineage [data-node=a]')
  expect(store.snapshot().nodeId).toBe('a')
  expect(entries()).toEqual(['root', 'a'])
  expect(find('[aria-current=step]').dataset.node).toBe('a')
  expect(cy.nodes('.current').map(n => n.id())).toEqual(['a'])
  expect(cy.$id('leaf').hasClass('dim')).toBe(true)
  expect(cy.edges('.path').map(e => e.target().id())).toEqual(['a'])
  expect(create).toHaveBeenCalledOnce()
  expect(fit).not.toHaveBeenCalled()
  expect(json).not.toHaveBeenCalled()
  expect(cy.pan()).toEqual(pan)
  expect(cy.zoom()).toBe(1)
  await click('.lb-zoom-bar [aria-label="放大图谱"]')
  expect(cy.zoom()).toBe(1.25)
  await click('.lb-zoom-bar [aria-label="缩小图谱"]')
  expect(cy.zoom()).toBeCloseTo(1)
  await click('.lb-zoom-bar [aria-label="居中适配"]')
  await click('.lb-graph-head [aria-label="居中适配"]')
  expect(fit).toHaveBeenCalledTimes(2)
  expect(fit).toHaveBeenCalledWith(undefined, 28)
})

it('reorients full-map endpoints and curves in place while keeping hits bright and lineage independent of filters', async () => {
  const { render, core, create, entries, click, find } = await mount()
  await render('vertical')
  const cy = core()
  expect(find('.lb-graph-large .lb-expand')).toBeNull()
  const edge = cy.$id('edge:a')
  const before = edge.data('cpd')
  await render('horizontal', ['c'])
  expect(create).toHaveBeenCalledOnce()
  expect(cy.destroyed()).toBe(false)
  expect(edge.style('source-endpoint')).toBe('50% 0%')
  expect(edge.style('target-endpoint')).toBe('-50% 0%')
  expect(edge.data('cpd')).not.toEqual(before)
  const { weights, distances } = edgeCurve(cy.$id('root').position(), cy.$id('a').position(), 'horizontal')
  expect(edge.data('cpw')).toEqual(weights)
  expect(edge.data('cpd')).toEqual(distances)
  expect(cy.$id('c').hasClass('dim')).toBe(false)
  expect(cy.$id('c').hasClass('match')).toBe(true)
  expect(cy.$id('c').style('opacity')).toBe('1')
  expect(cy.$id('b').hasClass('dim')).toBe(true)
  expect(entries()).toEqual(['root', 'a', 'leaf'])
  const fit = vi.spyOn(cy, 'fit')
  await click('[data-node=a]')
  expect(entries()).toEqual(['root', 'a'])
  expect(fit).not.toHaveBeenCalled()
  await render('horizontal', [], ['b', 'c'])
  expect(cy.nodes().map(n => n.id()).sort()).toEqual(['b', 'c'])
  expect(cy.edges()).toHaveLength(0)
  expect(entries()).toEqual(['root', 'a'])
})

it('keeps siblings and descendants accessible without canvas, respecting the full-map filters', async () => {
  const { render, create, find, click, store, entries } = await mount(false)
  await render()
  expect(find('[data-fallback=true]')).toBeTruthy()
  expect(find('.lb-lineage')).toBeNull()
  expect(find('.lb-zoom-bar')).toBeNull()
  expect(entries().sort()).toEqual(Object.keys(tree.nodes).sort())
  expect(find('[data-node=b]').dataset.path).toBe('false')
  await click('[data-node=b]')
  expect(store.snapshot().nodeId).toBe('b')
  expect(find('[data-node=b]').dataset.path).toBe('true')
  await render('horizontal', ['leaf'], ['a', 'leaf'])
  expect(entries()).toEqual(['a', 'leaf'])
  expect(find('[data-node=leaf]').dataset.match).toBe('true')
  await click('[data-node=leaf]')
  expect(store.snapshot().nodeId).toBe('leaf')
  expect(create).not.toHaveBeenCalled()
})
