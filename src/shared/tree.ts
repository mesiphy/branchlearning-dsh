import type { LearningNode, LearningTree } from './types.js'

export function childrenByParent(tree: LearningTree) {
  const groups = new Map<string, LearningNode[]>()
  for (const node of Object.values(tree.nodes)) {
    if (node.parentId === null) continue
    const children = groups.get(node.parentId) ?? []
    children.push(node)
    groups.set(node.parentId, children)
  }
  for (const children of groups.values()) {
    children.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  }
  return groups
}

export function preorder(tree: LearningTree, root = tree.rootNodeId) {
  const children = childrenByParent(tree)
  const result: Array<{ node: LearningNode; depth: number }> = []
  function visit(node: LearningNode, depth: number) {
    result.push({ node, depth })
    for (const child of children.get(node.id) ?? []) visit(child, depth + 1)
  }
  visit(tree.nodes[root]!, 0)
  return result
}
