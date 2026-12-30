import { z } from 'zod'

export const TitleSource = z.enum(['auto-pending', 'auto', 'user'])
export type TitleSource = z.infer<typeof TitleSource>

export const TreeStatus = z.enum(['active', 'organized', 'archived'])
export type TreeStatus = z.infer<typeof TreeStatus>
export const QuestionType = z.enum([
  'root', 'prerequisite', 'clarification', 'deepening', 'application', 'challenge',
])
export type QuestionType = z.infer<typeof QuestionType>
export const branchTypes = QuestionType.exclude(['root'])

const nonEmpty = z.string().trim().min(1)
const nodeIds = z.array(z.string().min(1))
export const LearningMapDraftSchema = z.strictObject({
  summary: nonEmpty,
  reviewOrder: z.array(z.strictObject({ nodeId: z.string().min(1), reason: nonEmpty })).min(1),
  keyInsights: z.array(z.strictObject({
    title: nonEmpty, detail: nonEmpty, sourceNodeIds: nodeIds.min(1),
  })),
  openQuestions: z.array(z.strictObject({
    question: nonEmpty, suggestedTitle: nonEmpty.max(60), questionType: branchTypes, relatedNodeIds: nodeIds,
  })),
})
export type LearningMapDraft = z.infer<typeof LearningMapDraftSchema>
export const LearningStatus = z.enum(['todo', 'exploring', 'understood', 'uncertain'])
export type LearningStatus = z.infer<typeof LearningStatus>
export const ReviewStatus = z.enum(['exploring', 'draft_ready', 'confirmed', 'outdated'])
export type ReviewStatus = z.infer<typeof ReviewStatus>

export const ThemeMode = z.enum(['host', 'watercolor'])
export const LearnBranchConfigSchema = z.strictObject({
  vaultPath: z.string().regex(/^[^\0]*$/),
  dataDir: z.string().regex(/^[^\0]*$/),
  maxNodesPerTree: z.int().positive(),
  defaultAutoCanvas: z.boolean(),
  autoTitle: z.boolean(),
  themeMode: ThemeMode,
})
export type LearnBranchConfig = z.infer<typeof LearnBranchConfigSchema>
export const defaults = {
  vaultPath: '',
  dataDir: '',
  maxNodesPerTree: 50,
  defaultAutoCanvas: true,
  autoTitle: true,
  themeMode: 'host',
} as const satisfies LearnBranchConfig

export const DisplayConfigSchema = LearnBranchConfigSchema.pick({
  maxNodesPerTree: true, defaultAutoCanvas: true, autoTitle: true, themeMode: true,
})
export type DisplayConfig = z.infer<typeof DisplayConfigSchema>

const id = z.string().min(1)
export const timestamp = z.iso.datetime({ offset: true })
export const fileName = z.string().trim().min(1).max(180)
  .regex(/^(?!\.)(?!.*\.\.)(?!.*\.$)[^/\\<>:"|?*\p{Cc}]+$/u)

export const ConfirmedNoteSchema = z.strictObject({
  revision: z.int().positive(),
  fileName,
  confirmedAt: timestamp,
  contentSha256: z.string().regex(/^[a-f\d]{64}$/i),
  lastSyncedTurn: z.int().nonnegative(),
}).readonly()
export type ConfirmedNote = z.infer<typeof ConfirmedNoteSchema>

export const LearningNodeSchema = z.strictObject({
  id,
  treeId: id,
  parentId: id.nullable(),
  sessionId: id,
  forkCutSeq: z.int().nonnegative().optional(),
  titleSource: TitleSource.optional(),
  shortTitle: z.string().min(1).max(60),
  preview: z.string().max(240).optional(),
  lastCompletedSeq: z.int().nonnegative().optional(),
  initialPrompt: z.string().min(1),
  questionType: QuestionType,
  learningStatus: LearningStatus,
  reviewStatus: ReviewStatus,
  excerpt: z.string().optional(),
  injectedParentNoteRev: z.int().positive().optional(),
  confirmedNote: ConfirmedNoteSchema.optional(),
  createdAt: timestamp,
  updatedAt: timestamp,
}).readonly()
export type LearningNode = z.infer<typeof LearningNodeSchema>

const treeFields = {
  id,
  titleSource: TitleSource.optional(),
  title: z.string().min(1),
  description: z.string().optional(),
  rootNodeId: id,
  cwd: z.string().min(1),
  vaultFolderName: fileName,
  status: TreeStatus,
  createdAt: timestamp,
  updatedAt: timestamp,
}

export const LearningTreeSummarySchema = z.strictObject({
  ...treeFields,
  nodeCount: z.int().positive(),
  confirmedCount: z.int().nonnegative(),
}).readonly()
export type LearningTreeSummary = z.infer<typeof LearningTreeSummarySchema>

// The first two positions always identify the endpoints. Keep writing the
// original pair for unannotated links so existing trees need no migration.
const StudyLinkSchema = z.union([z.tuple([id, id]), z.tuple([id, id, z.string().trim()])])
export type StudyLink = z.infer<typeof StudyLinkSchema>

export const LearningTreeSchema = z.strictObject({
  schemaVersion: z.literal(2),
  ...treeFields,
  originSource: z.strictObject({
    sessionId: id,
    messageId: id.optional(),
    cutSeq: z.int().nonnegative(),
    excerpt: z.string().optional(),
  }).readonly().optional(),
  latestSummaryFile: z.string().optional(),
  latestCanvasFile: z.string().optional(),
  // Undirected study links are independent from the single-parent session tree.
  links: z.array(StudyLinkSchema).readonly().optional(),
  nodes: z.record(id, LearningNodeSchema).readonly(),
}).readonly()
export type LearningTree = z.infer<typeof LearningTreeSchema>

export function summarizeTree(tree: LearningTree): LearningTreeSummary {
  const { id, title, titleSource, description, rootNodeId, cwd, vaultFolderName, status, createdAt, updatedAt } = tree
  const nodes = Object.values(tree.nodes)
  return {
    id, title, titleSource, description, rootNodeId, cwd, vaultFolderName, status, createdAt, updatedAt,
    nodeCount: nodes.length, confirmedCount: nodes.filter(n => n.reviewStatus === 'confirmed').length,
  }
}
