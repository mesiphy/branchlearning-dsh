import { childrenByParent } from '../../shared/tree.js'
import type { LearningNode, LearningTree } from '../../shared/types.js'

export function ancestors(tree: LearningTree, nodeId: string) {
  const path: LearningNode[] = []
  for (let node = tree.nodes[nodeId]; node; node = node.parentId ? tree.nodes[node.parentId] : undefined) {
    path.unshift(node)
  }
  return path
}

export const NODE_WIDTH = 148
export const NODE_HEIGHT = 36
export type Orientation = 'vertical' | 'horizontal'
type Point = { x: number; y: number }

export function layout(tree: LearningTree, orientation: Orientation = 'vertical') {
  const children = childrenByParent(tree)
  const points = new Map<string, Point>()
  const vertical = orientation === 'vertical'
  const siblingStep = vertical ? NODE_WIDTH + 24 : NODE_HEIGHT + 26
  const depthStep = vertical ? NODE_HEIGHT + 52 : NODE_WIDTH + 56
  let leaf = 0
  function visit(id: string, depth: number): number {
    const list = children.get(id) ?? []
    const offsets = list.map(child => visit(child.id, depth + 1))
    const offset = offsets.length ? (offsets[0]! + offsets.at(-1)!) / 2 : siblingStep * leaf++
    points.set(id, { x: offset, y: depth * depthStep })
    return offset
  }
  const center = visit(tree.rootNodeId, 0)
  for (const point of points.values()) {
    point.x -= center
    if (!vertical) [point.x, point.y] = [point.y, point.x]
  }
  return points
}

// Express the two bends halfway across the gap in Cytoscape's endpoint
// coordinates: a fraction along ST and a signed distance along its normal.
export function edgeCurve(from: Point, to: Point, orientation: Orientation) {
  const vertical = orientation === 'vertical'
  const dx = to.x - from.x - (vertical ? 0 : NODE_WIDTH)
  const dy = to.y - from.y - (vertical ? NODE_HEIGHT : 0)
  const length = Math.hypot(dx, dy)
  if (Math.abs(vertical ? dx : dy) < 1 || length < 1) return { weights: [0.5], distances: [0] }

  const gap = vertical ? dy : dx
  const weight = 0.5 * gap * gap / (dx * dx + dy * dy)
  const distance = (vertical ? 0.5 : -0.5) * dx * dy / length
  return { weights: [weight, 1 - weight], distances: [distance, -distance] }
}
