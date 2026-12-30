import cytoscape, { type Core, type ElementDefinition } from 'cytoscape'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { LearningNode, LearningTree } from '../../shared/types.js'
import { ancestors, edgeCurve, layout, type Orientation } from '../graph/layout.js'
import { cardLabel, graphStyle } from '../graph/style.js'
import type { WidgetProps } from '../locales.js'
import { useView } from '../store.js'
import { titleState } from './titleState.js'

interface MapOptions {
  orientation: Orientation
  visible: ReadonlySet<string>
  matches: ReadonlySet<string>
}

function zoomAtCenter(cy: Core, level: number) {
  cy.zoom({
    level: Math.max(cy.minZoom(), Math.min(cy.maxZoom(), level)),
    renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
  })
}

function fitCards(cy: Core) {
  cy.fit(undefined, 28)
  // Keep small trees at reading scale and leave room for manual zoom.
  if (cy.zoom() > 1.5) zoomAtCenter(cy, 1.5)
}

function elementsFor(tree: LearningTree, orientation: Orientation, visible?: ReadonlySet<string>) {
  const positions = layout(tree, orientation)
  const elements: ElementDefinition[] = []
  for (const node of Object.values(tree.nodes)) {
    const { id, parentId, learningStatus, reviewStatus } = node
    if (visible && !visible.has(id)) continue
    const position = positions.get(id)!
    const classes = [parentId ? 'child' : 'root', learningStatus, 'review-' + reviewStatus]
    if (node.titleSource === 'auto-pending') classes.push('title-pending')
    elements.push({ data: { id, label: cardLabel(node) }, position, classes })
    if (parentId && (!visible || visible.has(parentId))) {
      const { weights, distances } = edgeCurve(positions.get(parentId)!, position, orientation)
      elements.push({ data: { id: 'edge:' + id, source: parentId, target: id, cpw: weights, cpd: distances } })
    }
  }
  return elements
}

function statusLabel(item: LearningNode, current: boolean, t: WidgetProps['t']) {
  if (item.reviewStatus === 'confirmed' && item.confirmedNote) return t('confirmed') + ' · v' + item.confirmedNote.revision
  if (item.reviewStatus === 'outdated' || item.reviewStatus === 'confirmed') return t(item.reviewStatus)
  if (current) return t('current')
  return t(item.reviewStatus === 'draft_ready' ? item.reviewStatus : item.learningStatus)
}

function Lineage({ store, t, chain }: WidgetProps & { chain: LearningNode[] }) {
  const list = useRef<HTMLOListElement>(null)
  const current = chain.at(-1)?.id
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight
  }, [current])

  return <>
    <div className="lb-lineage-head">
      <strong>{t('upstreamCount', { count: chain.length })}</strong>
      <small>{t('lineageHint')}</small>
    </div>
    <ol ref={list} className="lb-lineage" aria-label={t('upstream')}>
      {chain.map(item => {
        const selected = item.id === current
        const state = item.reviewStatus
        return <li key={item.id}>
          <button className="lb-btn" {...titleState(item.titleSource)}
            data-node={item.id} data-path="true" aria-current={selected ? 'step' : undefined} aria-pressed={selected}
            title={item.shortTitle + ' · ' + t(item.learningStatus) + ' · ' + t(state)}
            onClick={() => store.selectNode(item.id)}>
            <span className="lb-lineage-title">{item.shortTitle}</span>
            <small data-review={state}>{statusLabel(item, selected, t)}</small>
          </button>
        </li>
      })}
    </ol>
  </>
}

export function GraphNavigator({ store, t, full }: WidgetProps & { full?: MapOptions }) {
  const { orientation = 'vertical', visible, matches } = full ?? {}
  const previousDirection = useRef<Orientation>(orientation)
  const { tree, nodeId, theme } = useView(store)
  const treeId = tree?.id
  const count = Object.keys(tree?.nodes ?? {}).length
  const canvas = useRef<HTMLDivElement>(null)
  const graph = useRef<Core>(null)
  const [fallback, setFallback] = useState(false)
  useEffect(() => {
    const container = canvas.current
    if (!treeId || !container) return
    const win = container.ownerDocument.defaultView
    if (!win?.CanvasRenderingContext2D || !win.ResizeObserver) {
      setFallback(true)
      return
    }
    const cy = cytoscape({
      container, layout: { name: 'preset', fit: false },
      autoungrabify: true, minZoom: 0.05, maxZoom: 3,
    })
    cy.on('tap', 'node', event => store.selectNode(event.target.id()))
    cy.on('mouseover', 'node', event => {
      container.title = store.snapshot().tree?.nodes[event.target.id()]?.shortTitle ?? ''
    })
    cy.on('mouseout', 'node', () => container.removeAttribute('title'))
    graph.current = cy
    const resize = new win.ResizeObserver(() => cy.resize())
    resize.observe(container)
    return () => {
      container.removeAttribute('title')
      resize.disconnect()
      cy.destroy()
      graph.current = null
    }
  }, [treeId, store])

  useEffect(() => {
    const cy = graph.current
    const element = canvas.current
    if (cy && element) cy.style(graphStyle(element, theme.scheme === 'dark', orientation))
  }, [treeId, store, theme.scheme, theme.mode, theme.revision, orientation])

  useEffect(() => {
    const cy = graph.current
    if (!cy || !tree) return
    const changedSize = cy.nodes().length !== (visible?.size ?? count)
    cy.json({ elements: elementsFor(tree, orientation, visible) })
    if (changedSize || previousDirection.current !== orientation) fitCards(cy)
    previousDirection.current = orientation
  }, [tree, count, store, orientation, visible])

  const chain = useMemo(() => tree && nodeId ? ancestors(tree, nodeId) : [], [tree, nodeId])
  const path = useMemo(() => new Set(chain.map(n => n.id)), [chain])
  useEffect(() => {
    const cy = graph.current
    if (!cy) return
    cy.batch(() => {
      cy.elements('.current, .path, .match, .dim').removeClass('current path match dim')
      for (const id of path) {
        cy.$id(id).addClass('path')
        cy.$id('edge:' + id).addClass('path')
      }
      if (nodeId) cy.$id(nodeId).addClass('current')
      if (matches) for (const id of matches) cy.$id(id).addClass('match')
      if (nodeId) cy.nodes().not('.path, .match').addClass('dim')
    })
  }, [path, nodeId, store, orientation, visible, matches])

  const fit = () => { if (graph.current) fitCards(graph.current) }
  function zoom(factor: number) {
    const cy = graph.current
    if (cy) zoomAtCenter(cy, cy.zoom() * factor)
  }

  return <aside className={full ? 'lb-graph-large' : 'lb-graph'} aria-label={t('graph')}>
    <div className="lb-graph-head">
      <strong>{t('graph')} <span>{count}</span></strong>
      <button className="lb-btn" disabled={!tree || fallback} aria-label={t('fit')} onClick={fit}>{t('fitShort')}</button>
      {!full && <button className="lb-btn lb-expand" disabled={!tree}
        onClick={() => store.set({ fullMap: true, outline: false, notice: undefined })}>{t('fullMap')}</button>}
    </div>
    <div className="lb-canvas-frame" hidden={fallback}>
      <div className="lb-canvas" ref={canvas} />
      {!fallback && tree && <div className="lb-zoom-bar" role="group" aria-label={t('zoom')}>
        <button className="lb-btn" aria-label={t('zoomOut')} onClick={() => zoom(0.8)}>−</button>
        <button className="lb-btn" aria-label={t('fit')} onClick={fit}>{t('fitShort')}</button>
        <button className="lb-btn" aria-label={t('zoomIn')} onClick={() => zoom(1.25)}>+</button>
      </div>}
    </div>
    {fallback ? <div className="lb-map-list" data-fallback="true">
      {Object.values(tree?.nodes ?? {}).filter(n => !visible || visible.has(n.id)).map(node => <button key={node.id} {...titleState(node.titleSource)} className="lb-btn"
        aria-pressed={node.id === nodeId} data-path={path.has(node.id)} data-node={node.id} data-match={matches?.has(node.id)}
        title={t(node.learningStatus) + ' · ' + t(node.reviewStatus)}
        onClick={() => store.selectNode(node.id)}>
        {node.parentId === null ? '◆ ' : '↳ '}{node.shortTitle}
        <small>{t(node.learningStatus)}</small>
      </button>)}
    </div> : chain.length > 0 && <Lineage store={store} t={t} chain={chain} />}
    {!full && <button className="lb-btn lb-branch-cta" disabled={!tree || tree.status === 'archived'}
      onClick={() => store.branch()}>＋ {t('newBranch')}</button>}
  </aside>
}
