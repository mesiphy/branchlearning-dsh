import { z } from 'zod'
import { PublishedFields } from './note.js'
import {
  ConfirmedNoteSchema, DisplayConfigSchema, LearnBranchConfigSchema, LearningNodeSchema, LearningStatus,
  LearningTreeSchema, LearningTreeSummarySchema, QuestionType, fileName, timestamp, branchTypes, LearningMapDraftSchema,
} from './types.js'

export const channel = '/learnbranch'
const empty = z.strictObject({})
export const eventsPath = '/api/learnbranch/events'
const text = z.string().trim().min(1)
const title = text.max(60)
const treeId = text
const tree = LearningTreeSchema
const node = LearningNodeSchema
const treeResult = z.strictObject({ tree })
const nodeResult = z.strictObject({ tree, node })
export { branchTypes, LearningMapDraftSchema }
export const LearnBranchEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('node/outdated'), treeId, nodeId: text, updatedAt: timestamp }),
  z.strictObject({ type: z.literal('tree/updated'), treeId, updatedAt: timestamp }),
  z.strictObject({ type: z.literal('tree/list-changed'), updatedAt: timestamp }),
])
export type LearnBranchEvent = z.infer<typeof LearnBranchEventSchema>
export type ErrorCode = `learnbranch/${'bad-request' | 'not-found' | 'limit-exceeded' | 'conflict'
  | 'vault-not-configured' | 'vault-conflict' | 'invalid-path' | 'no-content' | 'llm-unavailable'
  | 'invalid-model-output' | 'fork-unavailable' | 'internal' | 'unknown-endpoint' | 'forbidden'}`

export const ConfigPatchSchema = LearnBranchConfigSchema.partial().refine(
  patch => Object.values(patch).some(value => value !== undefined),
  'Expected at least one configuration change',
)
const nodeRef = { treeId, nodeId: text }
const NoteTurnSchema = z.strictObject({
  number: z.int().positive(), complete: z.boolean(),
  question: z.string(), answers: z.array(z.strictObject({ messageId: text, markdown: text })),
})
export type NoteTurn = z.infer<typeof NoteTurnSchema>
const draftResult = z.strictObject({ tree, node, markdown: z.string() })
export const VaultConflictSchema = z.strictObject({
  fileName: z.string(), relativePath: z.string(), expectedSha256: z.string(),
  actualSha256: z.string(), diskMarkdown: z.string(),
  properties: z.strictObject({ disk: z.string(), node: z.string() }).optional(),
  changedAgain: z.boolean().optional(),
})
export type VaultConflict = z.infer<typeof VaultConflictSchema>

const cutKind = z.enum(['latest-completed-turn', 'latest-started']).optional()
const cwd = text.regex(/^[^\0]*$/).optional()
export const rpc = {
  'note/sources': {
    request: z.strictObject(nodeRef),
    response: z.strictObject({ turns: z.array(NoteTurnSchema), completed: z.int().nonnegative() }),
  },
  'note/readMessage': {
    request: z.strictObject({ sessionId: text, messageId: text }),
    response: z.strictObject({ markdown: text }),
  },
  'tree/setLink': {
    request: z.strictObject({ ...nodeRef, otherId: text, linked: z.boolean(), note: z.string().trim().optional() }),
    response: treeResult,
  },
  'tree/studyPlan': {
    request: z.strictObject({ treeId }),
    response: z.strictObject({ plan: LearningMapDraftSchema.nullable() }),
  },
  'note/readAnswer': {
    request: z.strictObject(nodeRef),
    response: z.strictObject({ markdown: z.string().nullable() }),
  },
  'branch/importFromChat': {
    request: z.strictObject({
      sourceSessionId: text, messageId: text.optional(), excerpt: text.optional(), cutKind,
      target: z.discriminatedUnion('kind', [
        z.strictObject({
          kind: z.literal('new-tree'), title: text.optional(), description: z.string().trim().optional(),
          shortTitle: title.optional(), initialPrompt: text, cwd,
        }),
        z.strictObject({
          kind: z.literal('existing-tree'), treeId, parentNodeId: text,
          shortTitle: title.optional(), initialPrompt: text, questionType: branchTypes.optional(),
        }),
      ]),
    }),
    response: nodeResult,
  },
  'branch/deleteSubtree': {
    request: z.strictObject(nodeRef),
    response: z.strictObject({ tree, deletedNodeIds: z.array(text), trashPath: text.optional() }),
  },
  'export/organize': {
    request: z.strictObject({ treeId, includeUnconfirmed: z.boolean().optional() }),
    response: z.strictObject({ tree, relativePath: text, draft: LearningMapDraftSchema }),
  },
  'export/canvas': {
    request: z.strictObject({ treeId }),
    response: z.strictObject({
      tree, relativePath: text, nodeCount: z.int().nonnegative(), edgeCount: z.int().nonnegative(),
    }),
  },
  'export/subtree': {
    request: z.strictObject({ ...nodeRef, fileName: z.string().optional() }),
    response: z.strictObject({ relativePath: text, fileName, includedNodeIds: z.array(text) }),
  },
  'fs/browseDirs': {
    request: z.strictObject({ path: z.string().optional() }),
    response: z.strictObject({
      currentPath: z.string(), parentPath: z.string().nullable(),
      directories: z.array(z.strictObject({ name: z.string(), path: z.string() })),
    }),
  },
  'note/getDraft': {
    request: z.strictObject(nodeRef),
    response: z.strictObject({
      markdown: z.string().nullable(), source: z.enum(['draft', 'confirmed', 'none']),
      confirmedMarkdown: z.string().nullable(),
      publishedFields: PublishedFields.optional(),
      externalConflict: VaultConflictSchema.optional(),
      suggestedFileName: fileName, confirmedNote: ConfirmedNoteSchema.optional(), externalModified: z.boolean(),
    }),
  },
  'note/readExternal': {
    request: z.strictObject(nodeRef), response: z.strictObject({ markdown: z.string() }),
  },
  'note/saveDraft': {
    request: z.strictObject({ ...nodeRef, markdown: z.string() }), response: draftResult,
  },
  'note/extractDraft': {
    request: z.strictObject({ ...nodeRef, mode: z.enum(['latest', 'summarize', 'incremental']), messageId: text.optional() }),
    response: z.strictObject({ markdown: text, through: z.int().nonnegative().optional() }),
  },
  'note/markReviewed': {
    request: z.strictObject({ ...nodeRef, through: z.int().nonnegative(), revision: z.int().positive() }),
    response: nodeResult,
  },
  'note/confirm': {
    request: z.strictObject({
      ...nodeRef, markdown: z.string(), fileName: z.string().optional(), learningStatus: LearningStatus.optional(),
      reviewedThrough: z.int().nonnegative().optional(),
      conflictResolution: z.enum(['overwrite', 'save-as']).optional(),
      overwriteTarget: z.strictObject({ fileName, actualSha256: z.string().regex(/^[a-f0-9]{64}$/) }).optional(),
    }),
    response: z.strictObject({ tree, node, relativePath: text, fileName, unchanged: z.boolean().optional() }),
  },
  'health/ping': {
    request: empty,
    response: z.strictObject({
      version: z.string().min(1),
      status: z.literal('ok'),
      config: DisplayConfigSchema,
    }),
  },
  'config/get': { request: empty, response: LearnBranchConfigSchema },
  'config/update': { request: ConfigPatchSchema, response: LearnBranchConfigSchema },
  'tree/list': {
    request: z.strictObject({ includeArchived: z.boolean().optional() }),
    response: z.strictObject({ trees: z.array(LearningTreeSummarySchema) }),
  },
  'tree/get': { request: z.strictObject({ treeId }), response: treeResult },
  'tree/create': {
    request: z.strictObject({
      title: text.optional(), initialPrompt: text, description: z.string().trim().optional(),
      cwd, agentPreset: text.optional(),
      modelSelection: z.strictObject({ provider: text, model: text, reasoningEffort: text.optional() }).optional(),
    }),
    response: z.strictObject({ tree, rootNode: node }),
  },
  'tree/update': {
    request: z.strictObject({
      treeId, title: text.optional(), description: z.string().trim().optional(), vaultFolderName: fileName.optional(),
    }).refine(v => v.title !== undefined || v.description !== undefined || v.vaultFolderName !== undefined),
    response: treeResult,
  },
  'tree/archive': {
    request: z.strictObject({ treeId, archived: z.boolean().optional() }), response: treeResult,
  },
  'branch/create': {
    request: z.strictObject({
      treeId, parentNodeId: text, shortTitle: title.optional(), initialPrompt: text,
      questionType: branchTypes.optional(), excerpt: text.optional(),
      cutKind,
    }),
    response: nodeResult,
  },
  'branch/updateMeta': {
    request: z.strictObject({
      treeId, nodeId: text, shortTitle: title.optional(), questionType: QuestionType.optional(),
      learningStatus: LearningStatus.optional(),
    }).refine(v => v.shortTitle !== undefined || v.questionType !== undefined || v.learningStatus !== undefined),
    response: nodeResult,
  },
}

export type Endpoint = keyof typeof rpc
export type RequestFor<E extends Endpoint> = z.infer<(typeof rpc)[E]['request']>
export type ResponseFor<E extends Endpoint> = z.infer<(typeof rpc)[E]['response']>

export type ChatImport = RequestFor<'branch/importFromChat'>
export type ChatSource = Omit<ChatImport, 'target'>
