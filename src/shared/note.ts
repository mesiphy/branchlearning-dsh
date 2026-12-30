import { z } from 'zod'
import { LearningStatus, QuestionType, type LearningNode, type LearningTree } from './types.js'

export const reserved = /^(con|conin\$|conout\$|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
const unsafe = /[/\\<>:"|?*#^[\]\p{Cc}]|\.{2,}/gu

export function sanitizeSegment(raw: string, fallback: string) {
  const safe = Array.from(raw.normalize('NFKC').replace(unsafe, '-')).slice(0, 60).join('')
    .replace(/^[.\s-]+|[.\s-]+$/g, '') || fallback
  return reserved.test(safe) ? '_' + safe : safe
}

export function noteFileName(input: string) {
  return sanitizeSegment(input.normalize('NFKC').trim().replace(/\.md$/i, ''), 'note') + '.md'
}

export const PublishedFields = z.object({
  title: z.string(), question_type: QuestionType, learning_status: LearningStatus, parent: z.string().optional(),
})
export type PublishedFields = z.infer<typeof PublishedFields>

export function wikiLink(node: LearningNode, prefix = '') {
  const title = node.shortTitle.replace(/[\r\n[\]|]/g, ' ')
  const stem = node.confirmedNote?.fileName.replace(/\.md$/i, '')
  return stem ? `[[${prefix}${stem}|${title}]]` : title
}

export function noteMetadata(tree: LearningTree, node: LearningNode, revision: number, date: string) {
  const parent = node.parentId && tree.nodes[node.parentId]
  return {
    learnbranch_schema: 2,
    tree_id: tree.id,
    node_id: node.id,
    title: node.shortTitle,
    question_type: node.questionType,
    learning_status: node.learningStatus,
    review_revision: revision,
    ...(parent && { parent_node_id: parent.id }),
    ...(parent && parent.confirmedNote && { parent: wikiLink(parent) }),
    updated_at: date,
  }
}

// Ignore timestamps and revision numbers when comparing user-visible fields.
export function publicationFields(tree: LearningTree, node: LearningNode) {
  return PublishedFields.parse(noteMetadata(tree, node, 0, ''))
}
