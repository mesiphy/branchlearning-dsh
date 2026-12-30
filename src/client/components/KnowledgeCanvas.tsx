import { LocateFixed, Minus, Plus } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import type { LearningNode, LearningTree } from '../../shared/types.js'
import { ancestors } from '../graph/layout.js'
import {
  boardLayout, canPlace, fitBoard, linkPath, placeLinkNotes, zoomAround, type BoardSettings,
  type Camera, type Point, type Size, type Spot,
} from '../graph/board.js'
import type { WidgetProps } from '../locales.js'
import { Status } from './BoardDetails.js'
import { titleState } from './titleState.js'

interface CanvasProps extends WidgetProps {
  tree: LearningTree; node: LearningNode; numbers: Map<string, string>
  prefs: BoardSettings; onPrefs: (settings: BoardSettings) => void
  hits?: Set<string>; cross?: Set<string>; route?: string[]; focused: boolean
  onOpen: (id: string) => void; onClose: () => void
  onShowLink: (from: string, to: string) => void
  legend: ReactNode
  arrange: number
}

type Gesture = {
  start: Point; pointer: number; id?: string; origin: Point; moved?: boolean
}

function useFieldSize() {
  const field = useRef<HTMLDivElement>(null)
  const [size, resize] = useState<Size>({ width: 1024, height: 502 })
  useLayoutEffect(() => {
    const el = field.current!
    const measure = () => {
      const width = el.clientWidth, height = el.clientHeight
      if (width && height) resize(old => old.width === width && old.height === height ? old : { width, height })
    }
    measure()
    const Observer = el.ownerDocument.defaultView?.ResizeObserver
    if (!Observer) return
    const observer = new Observer(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return { field, size }
}

function cardText(node: LearningNode) {
  return (node.preview || node.excerpt || node.initialPrompt).trim().replace(/\s+/g, ' ')
}

export function KnowledgeCanvas({
  t, store, tree, node, numbers, prefs, onPrefs, hits, cross, route, focused, onOpen, onClose, legend, arrange, onShowLink,
}: CanvasProps) {
  const { field, size } = useFieldSize()
  const [pan, setPan] = useState<Camera>()
  const [moved, move] = useState<Spot>()
  const gesture = useRef<Gesture | undefined>(undefined)
  const suppress = useRef(false)
  const fingers = useRef(new Map<number, Point>())
  const { vertical, folded } = prefs
  const reviewing = !!route
  const base = useMemo(() => boardLayout(tree, size, prefs, hits, reviewing), [tree, size, prefs, hits, reviewing])
  const layout = useMemo(() => {
    if (!moved || !base.spots.has(moved.node.id)) return base
    const spots = new Map(base.spots)
    spots.set(moved.node.id, moved)
    return { ...base, spots }
  }, [base, moved])
  const { spots, w, h } = layout
  const selectedId = node.id
  const annotated = useMemo(() => reviewing ? [] : (tree.links ?? []).flatMap(([from, to, note]) => {
    if (!note || !base.spots.has(from) || !base.spots.has(to)) return []
    if (cross && from !== selectedId && to !== selectedId) return []
    return [{ from, to, note }]
  }), [tree.links, base, reviewing, cross, selectedId])
  const initial = pan ?? fitBoard(base, size, selectedId)
  const positions = placeLinkNotes(layout, size, initial, annotated)
  const available = positions ? size : { width: size.width, height: Math.max(1, size.height - 44) }
  const camera = pan ?? (positions ? initial : fitBoard(base, available, selectedId))
  const zoom = camera.zoom
  const hitIds = hits && JSON.stringify([...hits])
  const visibleIds = JSON.stringify([...base.spots.keys()])

  // Same-tree updates such as streaming a heading or editing a note must not
  // move the camera. Only structural changes invalidate its coordinate space.
  useLayoutEffect(() => {
    setPan(undefined)
    move(undefined)
    gesture.current = undefined
  }, [size, vertical, hitIds, visibleIds, arrange, reviewing])
  const lastSelection = useRef(selectedId)
  useLayoutEffect(() => {
    if (selectedId === lastSelection.current) return
    lastSelection.current = selectedId
    const spot = base.spots.get(selectedId)
    if (!spot) return
    setPan(current => {
      if (!current) return current
      const { x, y, zoom } = current
      const left = (spot.x - w / 2) * zoom + x, top = (spot.y - h / 2) * zoom + y
      if (left >= 0 && left + w * zoom <= size.width && top >= 0 && top + h * zoom <= size.height) return current
      return { x: size.width / 2 - spot.x * zoom, y: size.height / 2 - spot.y * zoom, zoom }
    })
  }, [base, w, h, selectedId, size])

  const active = useMemo(() => {
    if (hits) return new Set([...hits].flatMap(id => ancestors(tree, id).map(n => n.id)))
    return new Set([...ancestors(tree, selectedId).map(n => n.id),
      ...Object.values(tree.nodes).filter(n => n.parentId === selectedId).map(n => n.id)])
  }, [tree, selectedId, hits])

  const center = { x: available.width / 2, y: available.height / 2 }
  const current = spots.get(selectedId)
  const locate = () => {
    if (current) setPan({ zoom: 1, x: center.x - current.x, y: center.y - current.y })
    else setPan(fitBoard(layout, available))
  }
  const scale = (amount: number) => {
    const anchor = current && { x: current.x * zoom + camera.x, y: current.y * zoom + camera.y }
    const inside = anchor && anchor.x >= 0 && anchor.y >= 0 && anchor.x <= size.width && anchor.y <= size.height
    setPan(zoomAround(camera, inside ? anchor : center, amount))
  }
  useEffect(() => {
    const el = field.current!
    const wheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('.lb-note-strip')) return
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      const factor = e.deltaMode === 1 ? 16 : 1
      const dx = e.deltaX * factor, dy = e.deltaY * factor
      setPan(prev => {
        const from = prev ?? fitBoard(base, size, selectedId)
        if (e.ctrlKey || e.metaKey) return zoomAround(from, { x: e.clientX - rect.left, y: e.clientY - rect.top },
          Math.exp(Math.max(-.6, Math.min(.6, -dy * .009))))
        return { ...from, x: from.x - (e.shiftKey && !dx ? dy : dx), y: from.y - (e.shiftKey && !dx ? 0 : dy) }
      })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [base, size, field, selectedId])

  function start(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    suppress.current = false
    const target = e.target as HTMLElement
    if (target.closest('button:not([data-node]), .lb-note-strip')) return
    const start = { x: e.clientX, y: e.clientY }
    fingers.current.set(e.pointerId, start)
    if (fingers.current.size > 1) {
      suppress.current = true
      gesture.current = undefined
      move(undefined)
      for (const id of fingers.current.keys()) e.currentTarget.setPointerCapture(id)
      return
    }
    const id = !hits && !reviewing ? target.closest<HTMLElement>('[data-node]')?.dataset.node : undefined
    gesture.current = { start, pointer: e.pointerId, id, origin: id ? spots.get(id)! : camera }
  }

  function drag(e: PointerEvent<HTMLDivElement>) {
    const pointers = fingers.current
    if (!pointers.has(e.pointerId)) return
    const point = { x: e.clientX, y: e.clientY }
    const prior = pointers.get(e.pointerId)!
    pointers.set(e.pointerId, point)
    if (pointers.size === 2) {
      const other = [...pointers].find(([id]) => id !== e.pointerId)![1]
      const dist = (p: Point) => Math.max(1, Math.hypot(other.x - p.x, other.y - p.y))
      const rect = e.currentTarget.getBoundingClientRect()
      setPan(prev => zoomAround(prev ?? camera, { x: other.x - rect.left, y: other.y - rect.top }, dist(point) / dist(prior)))
      return
    }
    const down = gesture.current
    if (!down || down.pointer !== e.pointerId) return
    const dx = point.x - down.start.x, dy = point.y - down.start.y
    if (!down.moved && Math.hypot(dx, dy) < 5) return
    if (!down.moved) e.currentTarget.setPointerCapture(e.pointerId)
    down.moved = true
    suppress.current = true
    const origin = down.origin
    if (!down.id) setPan({ zoom, x: origin.x + dx, y: origin.y + dy })
    else {
      const spot = base.spots.get(down.id)
      if (spot) move({ ...spot, x: origin.x + dx / zoom, y: origin.y + dy / zoom })
    }
  }

  function finish(e: PointerEvent<HTMLDivElement>) {
    fingers.current.delete(e.pointerId)
    const down = gesture.current
    if (down?.pointer !== e.pointerId) return
    gesture.current = undefined
    move(undefined)
    if (!down.moved || !down.id || !moved || e.type !== 'pointerup' || !canPlace(base, down.id, moved)) return
    const axis = vertical ? 'down' : 'across'
    const old = prefs[axis][down.id] ?? { x: 0, y: 0 }
    const value = { x: old.x + moved.x - down.origin.x, y: old.y + moved.y - down.origin.y }
    onPrefs({ ...prefs, [axis]: { ...prefs[axis], [down.id]: value } })
    setPan(camera)
  }

  function fold(id: string) {
    const opening = folded.includes(id)
    if (!opening && ancestors(tree, selectedId).some(n => n.id === id)) store.selectNode(id)
    onPrefs({ ...prefs, folded: opening ? folded.filter(f => f !== id) : [...folded, id] })
  }

  const dots = new Map<string, { x: number; y: number; lit: boolean; shared: boolean }>()
  const notes = annotated.map(({ from, to, note }, index) => {
    const box = positions?.[index]
    const label = tree.nodes[from]!.shortTitle + ' ↔ ' + tree.nodes[to]!.shortTitle + ' · ' + note
    return <button className="lb-connection-note" key={JSON.stringify([from, to])}
      aria-label={label} title={label} onClick={() => onShowLink(from, to)}
      style={box && { left: box.x, top: box.y, width: box.width, height: box.height }}>
      <span>{numbers.get(from)} ↔ {numbers.get(to)}</span>
      <span>{note}</span>
    </button>
  })
  const paths = [...spots.values()].flatMap(b => {
    const a = b.node.parentId && spots.get(b.node.parentId)
    if (!a) return []
    const lit = active.has(a.node.id) && active.has(b.node.id)
    const x = vertical ? a.x : (a.x + b.x) / 2
    const y = vertical ? (a.y + b.y) / 2 : a.y
    const key = a.node.id + ':' + x + ':' + y
    const prev = dots.get(key)
    dots.set(key, { x, y, lit: !!prev?.lit || lit, shared: !!prev })
    return [{ id: b.node.id, lit, path: linkPath(layout, a, b) }]
  }).sort((a, b) => Number(a.lit) - Number(b.lit))

  return <>
    <div className="lb-field" ref={field} role="region" aria-label={t('graph')}
      onPointerDown={start} onPointerMove={drag} onPointerUp={finish} onPointerCancel={finish}
      onClickCapture={e => { if (e.detail && suppress.current) { suppress.current = false; e.stopPropagation() } }}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="lb-layer" style={{ transform: 'translate(' + camera.x + 'px,' + camera.y + 'px) scale(' + zoom + ')' }}>
        <svg className="lb-wires" fill="none" aria-hidden="true">
          {paths.map(p => <path key={p.id} data-lit={p.lit} data-muted={focused && !p.lit} d={p.path}/>)}
          {[...dots].map(([id, dot]) => dot.shared && <circle key={id} cx={dot.x} cy={dot.y} r={2.6} data-lit={dot.lit}/>)}
          {annotated.map(({ from, to }) => <path key={JSON.stringify([from, to])} className="lb-relation"
            d={linkPath(layout, spots.get(from)!, spots.get(to)!, true)}/>)}
          {current && cross && [...cross].map(id => {
            if (annotated.some(edge => edge.from === id || edge.to === id)) return null
            const target = spots.get(id)
            return target && <path key={'link:' + id} className="lb-relation" d={linkPath(layout, current, target, true)}/>
          })}
        </svg>
        {[...spots.values()].map(spot => {
          const n = spot.node, id = n.id
          const selected = id === selectedId
          const isFolded = folded.includes(id)
          const related = cross?.has(id)
          const order = route?.indexOf(id) ?? -1
          const text = cardText(n)
          const previewKind = n.preview ? (n.reviewStatus === 'exploring' ? 'answerPreview' : 'notePreview') : n.excerpt ? 'quote' : 'promptPreview'
          const tip = [n.shortTitle, t(n.learningStatus), t(n.reviewStatus)]
          if (!reviewing) tip.push(t(previewKind) + ' · ' + text.slice(0, 240))
          const dimmed = focused && !active.has(id) && !related
          return <div key={id} className="lb-unit" data-current={selected} data-lit={active.has(id)}
            data-related={!!related} data-dim={dimmed} data-state={n.learningStatus} data-vertical={vertical}
            data-drag={moved?.node.id === id} data-small={w < 204} data-tiny={w < 144} data-mini={w < 123}
            data-level={zoom < .52 ? 'far' : zoom < .82 || h < 90 ? 'near' : 'full'}
            style={{ left: spot.x - w / 2, top: spot.y - h / 2, width: w, height: h }}>
            <button className="lb-tile" data-node={id} aria-pressed={selected} data-match={!!hits?.has(id)}
              title={tip.join(' · ')} aria-label={n.shortTitle + ' · ' + t(n.learningStatus)}
              onClick={() => onOpen(id)}>
              <span className="lb-tile-head"><span><span className="lb-number">{numbers.get(id)}</span>
                <span className="lb-kind"> · {t(n.questionType)}</span></span>
                <Status t={t} value={n.learningStatus}/></span>
              <strong {...titleState(n.titleSource)}>{n.shortTitle}</strong>
              {!reviewing && <span className="lb-extract">{text}</span>}
            </button>
            {spot.count > 0 && !hits && !reviewing && <button className="lb-fold"
              title={t(isFolded ? 'unfold' : 'fold') + ' · ' + spot.count}
              aria-label={t(isFolded ? 'unfold' : 'fold') + ' · ' + n.shortTitle}
              aria-expanded={!isFolded} onClick={() => fold(id)}>{isFolded ? spot.count : <Minus size={13}/>}</button>}
            {order >= 0 && <span className="lb-order">{order + 1}</span>}
            {!reviewing && tree.status !== 'archived' && <button className="lb-add-child" title={t('followUp')}
              aria-label={t('followUp') + ' · ' + n.shortTitle} onClick={() => store.branch(id)}><Plus size={15}/></button>}
          </div>
        })}
      </div>
      {notes.length > 0 && <div className={positions ? 'lb-note-labels' : 'lb-note-strip'}
        role="group" aria-label={t('linkNotes')}>{notes}</div>}
    </div>
    <div className="lb-bottom">{legend}
      <div className="lb-control-row lb-scale" role="group" aria-label={t('zoom')}>
        <button className="lb-btn" onClick={() => scale(.8)} disabled={zoom <= .015} aria-label={t('zoomOut')}><Minus/></button>
        <button className="lb-btn" onClick={() => setPan(fitBoard(base, available))} aria-label={t('fit')} title={t('fit')}>{Math.round(zoom * 100)}%</button>
        <button className="lb-btn" onClick={() => scale(1.25)} disabled={zoom >= 2.5} aria-label={t('zoomIn')}><Plus/></button>
        <span className="lb-sep"/>
        <button className="lb-btn" title={t('centerCurrent')} aria-label={t('centerCurrent')} onClick={locate}><LocateFixed/></button>
      </div>
    </div>
  </>
}
