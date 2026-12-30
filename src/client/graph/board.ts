import { z } from 'zod'
import { childrenByParent, preorder } from '../../shared/tree.js'
import type { LearningMapDraft, LearningNode, LearningTree } from '../../shared/types.js'
import { ancestors } from './layout.js'

export type Point = { x: number; y: number }
export type Size = { width: number; height: number }
export type Camera = Point & { zoom: number }
export type Spot = Point & { node: LearningNode; count: number }
const point = z.object({ x: z.number().min(-50000).max(50000), y: z.number().min(-50000).max(50000) })
const offsets = z.record(z.string(), point)
const saved = z.object({
  vertical: z.boolean(), folded: z.array(z.string()), across: offsets, down: offsets,
})
export type BoardSettings = z.infer<typeof saved>
export const settingsKey = (treeId: string) => 'learnbranch.board.v1.' + treeId

export function readBoard(treeId: string): BoardSettings {
  try {
    return saved.parse(JSON.parse(localStorage.getItem(settingsKey(treeId)) ?? 'null'))
  } catch {
    return { vertical: false, folded: [], across: {}, down: {} }
  }
}

export function cardNumbers(tree: LearningTree) {
  return new Map(Object.values(tree.nodes).map((n, index) => [n.id, 'N' + String(index + 1).padStart(2, '0')]))
}

export function studyRoute(tree: LearningTree, plan?: LearningMapDraft) {
  const ids = new Set<string>()
  for (const step of plan?.reviewOrder ?? []) if (Object.hasOwn(tree.nodes, step.nodeId)) ids.add(step.nodeId)
  for (const { node } of preorder(tree)) ids.add(node.id)
  return [...ids]
}

export function relations(tree: LearningTree, node: LearningNode, plan?: LearningMapDraft) {
  const manual = new Set<string>()
  const notes = new Map<string, string>()
  const suggested = new Set<string>()
  const canLink = (n: LearningNode) => n.id !== node.id && n.parentId !== node.id && n.id !== node.parentId
  for (const [from, to, note] of tree.links ?? []) {
    const id = from === node.id ? to : to === node.id ? from : undefined
    if (!id || !Object.hasOwn(tree.nodes, id) || !canLink(tree.nodes[id]!)) continue
    manual.add(id)
    if (note) notes.set(id, note)
  }
  for (const insight of plan?.keyInsights ?? []) {
    if (!insight.sourceNodeIds.includes(node.id)) continue
    for (const id of insight.sourceNodeIds) {
      if (Object.hasOwn(tree.nodes, id) && canLink(tree.nodes[id]!) && !manual.has(id)) suggested.add(id)
    }
  }
  const options = Object.values(tree.nodes).filter(n => canLink(n) && !manual.has(n.id))
  return { manual, notes, suggested, options, all: new Set([...manual, ...suggested]) }
}

export function matchingNodes(tree: LearningTree, numbers: Map<string, string>, query: string, mastery: string, review: string) {
  const term = query.trim().toLowerCase()
  if (!term && !mastery && !review) return
  const result = new Set<string>()
  for (const n of Object.values(tree.nodes)) {
    if (mastery && n.learningStatus !== mastery || review && n.reviewStatus !== review) continue
    if (!term || [numbers.get(n.id), n.shortTitle, n.initialPrompt, n.excerpt, n.preview]
      .some(v => v?.toLowerCase().includes(term))) result.add(n.id)
  }
  return result
}

// Filter and fold before laying out the visible tree. A hit keeps its entire
// lineage, including intermediate nodes that don't match the selected state.
export function boardLayout(tree: LearningTree, size: Size, prefs: BoardSettings, hits?: Set<string>, reviewing = false) {
  const { width, height } = size
  const { vertical, folded } = prefs
  const children = childrenByParent(tree)
  const keep = hits && new Set([...hits].flatMap(id => ancestors(tree, id).map(n => n.id)))
  const shifts = vertical ? prefs.down : prefs.across
  const counts = new Map<string, number>()
  function descendants(id: string): number {
    const count = (children.get(id) ?? []).reduce((sum, child) => sum + 1 + descendants(child.id), 0)
    counts.set(id, count)
    return count
  }
  descendants(tree.rootNodeId)
  let levels = 0
  let leaves = 0
  const slots: { node: LearningNode; depth: number; row: number }[] = []
  function visit(node: LearningNode, depth: number): number {
    const item = { node, depth, row: 0 }
    slots.push(item)
    levels = Math.max(levels, depth + 1)
    const branch = !hits && !reviewing && folded.includes(node.id) ? [] : children.get(node.id) ?? []
    const rows = branch.filter(n => !keep || keep.has(n.id)).map(n => visit(n, depth + 1))
    item.row = rows.length ? (rows[0]! + rows.at(-1)!) / 2 : leaves++
    return item.row
  }
  visit(tree.nodes[tree.rootNodeId]!, 0)
  const columns = vertical ? leaves : levels
  const rows = vertical ? levels : leaves
  const gap = vertical ? (width < 500 ? 14 : 22)
    : width < 440 ? 22 : width < 630 ? 40 : width < 785 ? 52 : Math.min(105, Math.round(.102 * width))
  const margin = width < 445 ? 13 : Math.max(20, .045 * width)
  const minWidth = width < 440 ? 82 : width < 590 ? 118 : width < 720 ? 154 : 180
  const w = Math.max(minWidth, Math.min(244, Math.floor((width - 2 * margin - gap * (columns - 1)) / columns)))
  const tiny = w < 144
  const short = height < 400 && rows >= 4
  const h = tiny ? 74 : reviewing || short ? 68 : w < 204 ? 98 : 105
  const dx = w + gap
  const dy = Math.max(h + (vertical ? 54 : 20), Math.min(vertical ? 185 : 148, Math.floor((height - 8) / rows)))
  const spots = new Map<string, Spot>()
  // A drag changes only presentation. Revalidate it on resize, fold and tree
  // growth so a previously saved offset cannot cover a newly placed card.
  for (const { node, depth, row } of slots) {
    const x = (vertical ? row : depth) * dx
    const y = (vertical ? depth : row) * dy
    spots.set(node.id, { node, count: counts.get(node.id)!, x, y })
  }
  const layout = { spots, w, h, vertical }
  if (!keep && !reviewing) {
    for (const spot of spots.values()) {
      const by = shifts[spot.node.id]
      if (!by) continue
      const target = { x: spot.x + by.x, y: spot.y + by.y }
      if (canPlace(layout, spot.node.id, target)) Object.assign(spot, target)
    }
  }
  return layout
}

export type BoardLayout = ReturnType<typeof boardLayout>
export function canPlace(layout: { spots: Map<string, Spot>; w: number; h: number }, id: string, target: Point) {
  for (const spot of layout.spots.values()) {
    if (spot.node.id !== id && Math.abs(target.x - spot.x) < layout.w + 12 && Math.abs(target.y - spot.y) < layout.h + 14) return false
  }
  return true
}

export function linkPoints(layout: BoardLayout, a: Point, b: Point, cross = false) {
  const { w, h, vertical } = layout
  const pt = (x: number, y: number) => vertical ? { x: y, y: x } : { x, y }
  const ax = vertical ? a.y : a.x, ay = vertical ? a.x : a.y
  const bx = vertical ? b.y : b.x, by = vertical ? b.x : b.y
  const half = (vertical ? h : w) / 2
  if (Math.abs(bx - ax) < half * 2 + 6) {
    const edge = Math.max(ax, bx) + half + 11
    return [pt(ax + half, ay), pt(edge, ay), pt(edge, by), pt(bx + half, by)]
  }
  const direction = Math.sign(bx - ax)
  const x = ax + direction * half, end = bx - direction * half
  const shift = cross ? Math.sign(by - ay || 1) * (vertical ? w : h) * .23 : 0
  const rail = x + (end - x) * (cross ? (direction === 1 ? .73 : .27) : .5)
  return [pt(x, ay + shift), pt(rail, ay + shift), pt(rail, by - shift), pt(end, by - shift)]
}

export function linkPath(layout: BoardLayout, a: Point, b: Point, cross = false) {
  return 'M' + linkPoints(layout, a, b, cross).map(p => p.x + ' ' + p.y).join('L')
}

export type AnnotatedLink = { from: string; to: string; note: string }

type Box = Point & Size

// Lay out labels in screen pixels so the text stays legible at any zoom.
// Always touch the actual connector. When no collision-free spot exists,
// switch to the canvas caption row instead of covering cards or controls.
export function placeLinkNotes(layout: BoardLayout, size: Size, camera: Camera, links: AnnotatedLink[]): Box[] | null {
  if (!links.length) return []
  if (size.width < 510 || camera.zoom < .6 || links.length > 6) return null
  const screen = (p: Point) => ({ x: p.x * camera.zoom + camera.x, y: p.y * camera.zoom + camera.y })
  const { spots, w, h } = layout
  const cards = [...spots.values()].map(p => ({
    ...screen(p), width: w * camera.zoom + 18, height: h * camera.zoom + 23,
  }))
  const placed: Box[] = []
  function free(box: Box) {
    const { x, y, width, height } = box
    if (x < width / 2 + 4 || x > size.width - width / 2 - 4 ||
        y < height / 2 + 4 || y > size.height - height / 2 - 4) return false
    const outside = (other: Box) => Math.abs(x - other.x) >= (width + other.width) / 2 + 3 ||
      Math.abs(y - other.y) >= (height + other.height) / 2 + 3
    return cards.every(outside) && placed.every(outside)
  }
  for (const { from, to, note } of links) {
    const a = spots.get(from), b = spots.get(to)
    if (!a || !b) return null
    const points = linkPoints(layout, a, b, true).map(screen)
    const width = Math.max(114, Math.min(204, note.length * 12 + 25))
    const height = note.length > 14 ? 60 : 44
    const candidates: Box[] = []
    for (const i of [1, 0, 2]) {
      const start = points[i]!, end = points[i + 1]!
      for (const part of [.5, .3, .7, .12, .88]) {
        const x = start.x + part * (end.x - start.x)
        const y = start.y + part * (end.y - start.y)
        candidates.push({ x, y, width, height })
        for (const sign of [1, -1]) {
          if (start.x === end.x) candidates.push({ x: x + sign * (width / 2 - 2), y, width, height })
          else candidates.push({ x, y: y + sign * (height / 2 - 2), width, height })
        }
      }
    }
    const chosen = candidates.find(free)
    if (!chosen) return null
    placed.push(chosen)
  }
  return placed
}

export function fitBoard(layout: BoardLayout, size: Size, focus?: string): Camera {
  const spots = [...layout.spots.values()]
  const xs = spots.map(p => p.x), ys = spots.map(p => p.y)
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
  const fit = Math.min(1, (size.width - 24) / (x1 - x0 + layout.w), (size.height - 20) / (y1 - y0 + layout.h))
  const spot = focus && fit < .72 ? layout.spots.get(focus) : undefined
  const zoom = Math.max(spot ? .85 : .015, fit)
  return { zoom, x: size.width / 2 - (spot?.x ?? (x0 + x1) / 2) * zoom,
    y: size.height / 2 - (spot?.y ?? (y0 + y1) / 2) * zoom }
}

export function zoomAround(camera: Camera, anchor: Point, factor: number): Camera {
  const zoom = Math.max(.015, Math.min(2.5, camera.zoom * factor))
  return { zoom, x: anchor.x - (anchor.x - camera.x) * zoom / camera.zoom,
    y: anchor.y - (anchor.y - camera.y) * zoom / camera.zoom }
}
