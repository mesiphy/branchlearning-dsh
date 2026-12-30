import { VaultConflictSchema, type RequestFor, type VaultConflict } from '../shared/rpc-contract.js'
import type { LearningNode, LearningStatus } from '../shared/types.js'
import { RpcError } from './rpc-client.js'
import { noteFileName, publicationFields, type PublishedFields } from '../shared/note.js'
import type { TreeStore } from './store.js'
import { containsPassage, planMerge, suggestionParts, type Proposal } from './note-content.js'

export type { Proposal } from './note-content.js'

export interface DraftState {
  loaded: boolean
  markdown: string
  fileName: string
  manualName?: boolean
  // Only an explicit choice in the editor overrides the current node status.
  learningStatus?: LearningStatus
  dirty: boolean
  busy?: 'loading' | 'saving' | 'confirm'
  generating?: Proposal['mode']
  generationError?: string
  publishedFields?: PublishedFields
  notice?: 'saved' | 'published' | 'alreadyIncluded'
  conflict?: VaultConflict | true
  error?: string
  previous?: string
  proposal?: Proposal
  beforeApply?: string
  confirmedMarkdown?: string
  reviewedThrough?: number
  beforeThrough?: number
}

// One instance per node. Neither the autosave nor a delayed response consults
// the workspace's current selection to decide which note to read or write.
export class ReviewDraft {
  private readonly listeners = new Set<() => void>()
  private readonly ids: RequestFor<'note/getDraft'>
  private state: DraftState
  private timer?: ReturnType<typeof setTimeout>
  private editors = 0
  private get active() { return this.editors > 0 }
  private generation?: AbortController
  private saved = ''

  constructor(private readonly store: TreeStore, node: LearningNode) {
    this.ids = { treeId: node.treeId, nodeId: node.id }
    this.state = { loaded: false, markdown: '', fileName: '', dirty: false }
  }

  snapshot = () => this.state
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  set(patch: Partial<DraftState>) {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }

  open() {
    // While switching views the notebook can mount before the drawer's
    // passive cleanup runs. That cleanup must not deactivate the new editor.
    this.editors++
    if (this.editors === 1 && !this.state.dirty && !this.state.busy) void this.load()
    return () => {
      this.editors--
      if (this.active) return
      clearTimeout(this.timer)
      if (this.state.dirty) void this.save()
    }
  }

  private async run(busy: NonNullable<DraftState['busy']>, task: () => Promise<void>) {
    if (this.state.busy) return
    clearTimeout(this.timer)
    this.set({ busy, error: undefined, notice: undefined })
    try {
      await task()
    } catch (error) {
      if (error instanceof RpcError && error.code === 'learnbranch/vault-not-configured') {
        if (this.active) this.store.set({ modal: { kind: 'vault' } })
      } else if (error instanceof RpcError && error.code === 'learnbranch/vault-conflict') {
        const details = VaultConflictSchema.safeParse(error.details)
        this.set({ conflict: details.success ? details.data : true })
      } else {
        const message = error instanceof Error ? error.message : String(error)
        this.set({ error: message })
        if (busy === 'saving' && !this.active) this.store.set({ error: message })
      }
    } finally {
      this.set({ busy: undefined })
      // A newer edit may have arrived while the old revision was being saved.
      if (this.state.dirty && (busy !== 'saving' || !this.state.error)) this.schedule()
    }
  }

  load() {
    return this.run('loading', async () => {
      this.set({ loaded: false })
      const result = await this.store.call('note/getDraft', this.ids)
      const refreshed = (result.markdown ?? '') !== this.saved
      this.saved = result.markdown ?? ''
      this.set({
        loaded: true, markdown: this.saved, fileName: this.state.manualName ? this.state.fileName : result.suggestedFileName,
        publishedFields: result.publishedFields,
        confirmedMarkdown: result.confirmedMarkdown ?? undefined,
        ...(refreshed && { beforeApply: undefined, beforeThrough: undefined, reviewedThrough: undefined }),
        conflict: result.externalConflict ?? (result.externalModified || undefined),
        previous: result.externalModified ? this.state.previous : undefined,
      })
    })
  }

  discard() {
    clearTimeout(this.timer)
    this.generation?.abort()
    this.set({ dirty: false })
  }

  private schedule() {
    clearTimeout(this.timer)
    if (!this.active) void this.save()
    else this.timer = setTimeout(() => void this.save(), 650)
  }

  edit(markdown: string) {
    if (markdown === this.state.markdown) return
    const dirty = markdown !== this.saved || this.state.busy === 'saving'
    this.set({ markdown, dirty, notice: undefined, beforeApply: undefined })
    if (!dirty) { clearTimeout(this.timer); return }
    this.schedule()
  }

  async append(content: string) {
    if (!content.trim()) return false
    while (this.state.busy) {
      await new Promise<void>(resolve => {
        const stop = this.subscribe(() => { if (!this.state.busy) { stop(); resolve() } })
      })
    }
    // A closed editor may have been changed from another DSH window.
    if (!this.state.loaded || (!this.active && !this.state.dirty)) await this.load()
    if (!this.state.loaded) throw new Error(this.state.error)
    const previous = this.state.markdown
    if (containsPassage(previous, content)) {
      this.set({ notice: 'alreadyIncluded' })
      return false
    }
    const markdown = previous ? previous + '\n\n' + content.trim() : content.trim()
    this.set({ markdown, beforeApply: previous, beforeThrough: this.state.reviewedThrough, dirty: true, notice: undefined })
    await this.save()
    if (this.state.error) throw new Error(this.state.error)
    return true
  }

  save() {
    if (!this.state.dirty) return Promise.resolve()
    const { markdown } = this.state
    return this.run('saving', async () => {
      const result = await this.store.writeNote(() => this.store.call('note/saveDraft', { ...this.ids, markdown }))
      this.saved = markdown
      if (this.state.markdown === markdown) {
        this.set({ dirty: false, notice: result.node.reviewStatus === 'draft_ready' ? 'saved' : undefined })
      }
    })
  }

  // A suggestion is separate from the autosave lane. Typing or navigating
  // away while the model is busy must still flush the user's own text.
  async extract(mode: Proposal['mode'], messageId?: string) {
    if (this.state.proposal || this.generation || this.state.busy === 'confirm') return
    const controller = new AbortController()
    this.generation = controller
    this.set({ generating: mode, generationError: undefined })
    try {
      const result = await this.store.call('note/extractDraft', { ...this.ids, mode, messageId }, controller.signal)
      if (controller.signal.aborted) return
      if (containsPassage(this.state.markdown, result.markdown)) {
        this.set({ notice: 'alreadyIncluded' })
        return
      }
      this.set({ proposal: { ...result, mode, parts: suggestionParts(result.markdown), skipped: new Set() } })
    } catch (error) {
      if (!controller.signal.aborted) this.set({ generationError: error instanceof Error ? error.message : String(error) })
    } finally {
      this.generation = undefined
      this.set({ generating: undefined })
    }
  }

  cancelGeneration() { this.generation?.abort() }

  applyProposal(replace = false) {
    const { proposal, markdown } = this.state
    if (!proposal || this.state.busy && this.state.busy !== 'saving') return
    if (replace && (proposal.mode === 'incremental' || proposal.skipped.size)) return
    const { merged, complete, hasSelection } = planMerge(markdown, proposal, replace)
    if (!hasSelection || merged === markdown) return
    this.set({ proposal: undefined, beforeApply: markdown, markdown: merged, dirty: true, notice: undefined,
      beforeThrough: this.state.reviewedThrough,
      reviewedThrough: proposal.mode === 'incremental' ? complete ? proposal.through : undefined : this.state.reviewedThrough })
    this.schedule()
  }

  undoApply() {
    if (this.state.beforeApply !== undefined) {
      this.set({ reviewedThrough: this.state.beforeThrough })
      this.edit(this.state.beforeApply)
    }
  }

  markReviewed(through: number, revision: number) {
    return this.run('confirm', async () => {
      await this.store.writeNote(() => this.store.call('note/markReviewed', { ...this.ids, through, revision }))
      this.set({ reviewedThrough: undefined, beforeThrough: undefined })
    })
  }

  loadDisk() {
    return this.run('loading', async () => {
      const { conflict, markdown } = this.state
      const disk = conflict && conflict !== true ? conflict.diskMarkdown
        : (await this.store.call('note/readExternal', this.ids)).markdown
      // Loading a disk copy is reversible. Preserve unsaved local edits in the
      // private draft before showing the external text for comparison.
      if (this.state.dirty) await this.store.writeNote(() => this.store.call('note/saveDraft', { ...this.ids, markdown }))
      this.set({ previous: this.state.previous ?? markdown, markdown: disk, dirty: false })
    })
  }

  propertyChanges() {
    const { tree } = this.store.snapshot()
    const node = tree?.id === this.ids.treeId && tree.nodes[this.ids.nodeId]
    const { fileName, learningStatus, publishedFields: previous } = this.state
    if (!node || !tree || !node.confirmedNote || !previous) return
    const priorName = node.confirmedNote.fileName
    const current = publicationFields(tree, { ...node, learningStatus: learningStatus ?? node.learningStatus })
    const pairs = [
      ['filename', priorName, fileName.trim() ? noteFileName(fileName) : priorName],
      ['mastery', previous.learning_status, current.learning_status],
      ['shortTitle', previous.title, current.title],
      ['question', previous.question_type, current.question_type],
      ['targetNode', previous.parent ?? '—', current.parent ?? '—'],
    ] as const
    return pairs.filter(([, before, after]) => before !== after)
  }

  unchanged() {
    return this.state.confirmedMarkdown === this.state.markdown && this.propertyChanges()?.length === 0
  }

  confirm(conflictResolution?: 'overwrite' | 'save-as') {
    if (this.state.generating || this.state.proposal || (!conflictResolution && this.unchanged())) return Promise.resolve()
    return this.run('confirm', async () => {
      const { markdown, fileName, learningStatus, conflict } = this.state
      const overwriteTarget = conflictResolution === 'overwrite' && conflict && conflict !== true
        ? { fileName: conflict.fileName, actualSha256: conflict.actualSha256 } : undefined
      const result = await this.store.writeNote(() => this.store.call('note/confirm', {
        ...this.ids, markdown, fileName: fileName.trim() || undefined, conflictResolution, overwriteTarget,
        reviewedThrough: this.state.reviewedThrough,
        ...(learningStatus && { learningStatus }),
      }))
      this.saved = markdown
      this.set({
        dirty: false, fileName: result.fileName, learningStatus: undefined, manualName: undefined,
        confirmedMarkdown: markdown, reviewedThrough: undefined, beforeThrough: undefined,
        publishedFields: publicationFields(result.tree, result.node),
        conflict: undefined, previous: undefined, notice: result.unchanged ? undefined : 'published', beforeApply: undefined,
      })
    })
  }
}
