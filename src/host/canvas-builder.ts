import { preorder } from '../shared/tree.js'
import type { LearningStatus, LearningTree } from '../shared/types.js'

const colors: Record<LearningStatus, string> = {
  todo: '3', exploring: '5', understood: '4', uncertain: '2',
}

// Assign columns in preorder within each depth so a single chain stays vertical.
export function buildCanvas(tree: LearningTree, availableNodeIds: ReadonlySet<string>, summaryFile?: string) {
  const nodes = []
  const edges = []
  const columns = new Map<number, number>()
  const nearest = new Map<string, string>()
  const size = { width: 320, height: 140 }
  for (const { node, depth } of preorder(tree)) {
    const ancestor = node.parentId && nearest.get(node.parentId)
    if (!node.confirmedNote || !availableNodeIds.has(node.id)) {
      if (ancestor) nearest.set(node.id, ancestor)
      continue
    }
    const column = columns.get(depth) ?? 0
    columns.set(depth, column + 1)
    nodes.push({
      id: node.id, type: 'file', file: `${tree.vaultFolderName}/nodes/${node.confirmedNote.fileName}`,
      ...size, x: column * 380, y: depth * 220, color: colors[node.learningStatus],
    })
    if (ancestor) edges.push({
      id: 'edge-' + node.id, fromNode: ancestor, toNode: node.id, fromSide: 'bottom', toSide: 'top',
    })
    nearest.set(node.id, node.id)
  }
  if (summaryFile) nodes.push({
    id: 'summary-' + tree.id, type: 'file', file: `${tree.vaultFolderName}/${summaryFile}`,
    ...size, x: 0, y: -220, color: '6',
  })
  return { nodes, edges }
}
