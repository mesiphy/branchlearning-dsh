import { useSyncExternalStore } from 'react'
import { eventsPath, LearnBranchEventSchema, type RequestFor, type ChatSource, type ChatImport } from '../shared/rpc-contract.js'
import { summarizeTree, type LearningNode, type LearningTree, type LearningTreeSummary } from '../shared/types.js'
import type { Appearance } from './theme.js'
import { ReviewDraft } from './review.js'
import { RpcError, type RpcClient } from './rpc-client.js'

export type BranchDefaults = Pick<RequestFor<'branch/create'>, 'shortTitle' | 'questionType' | 'initialPrompt'>
export type NoteClip = { sessionId: string; messageId: string } | { sessionId: string; excerpt: string }
export type ClipResult = { text: string; duplicate?: boolean; error?: boolean; target?: RequestFor<'note/getDraft'> }
export type AnchorRect = { top: number; left: number; right: number; bottom: number; width: number; height: number }
type Modal =
  | { kind: 'clip'; source: NoteClip }
  | { kind: 'vault' } | { kind: 'tree' }
  | { kind: 'branch'; treeId: string; parentNodeId: string; defaults?: BranchDefaults; fromMap?: boolean }
  | { kind: 'annotate'; source: ChatSource; anchorRect?: AnchorRect }
  | { kind: 'organize'; treeId: string }
  | { kind: 'delete' | 'export'; treeId: string; nodeId: string }
interface View {
  theme: Appearance
  trees: LearningTreeSummary[]
  tree?: LearningTree
  treeId?: string
  nodeId?: string
  loading: boolean
  error?: string
  mode: 'explore' | 'review'
  left: boolean
  right: boolean
  focus: boolean
  archived: boolean
  modal?: Modal
  fullMap?: boolean
  outline?: boolean
  notice?: string
  clipResult?: ClipResult
  connection: 'offline' | 'connecting' | 'online'
}

export const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error)

export class TreeStore {
  private state: View = {
    theme: { scheme: 'light', revision: 0, mode: 'host', saving: false },
    trees: [], loading: false, mode: 'explore', left: true, right: false, focus: false,
    archived: false, connection: 'offline',
  }
  private readonly listeners = new Set<() => void>()
  private read?: AbortController
  private readonly lifetime = new AbortController()
  private writes = Promise.resolve()
  private clips = Promise.resolve()
  private readonly reviews = new Map<string, ReviewDraft>()

  constructor(readonly call: RpcClient, private readonly showPanel?: () => void) {}
  snapshot = () => this.state
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  set(patch: Partial<View>) {
    if (this.lifetime.signal.aborted) return
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }

  private themeRequest = 0
  theme = () => this.state.theme
  setTheme(patch: Partial<Appearance>) {
    this.set({ theme: { ...this.state.theme, ...patch } })
  }

  // The volatile reference is available before RPC. Persisted Host overrides
  // take precedence, unless a newer user action has already changed the mode.
  async restoreTheme(fallback: Appearance['mode']) {
    if (this.state.theme.saving) return
    const request = ++this.themeRequest
    if (request === 1) this.setTheme({ mode: fallback })
    try {
      const { themeMode } = await this.call('config/get', {}, this.lifetime.signal)
      if (request === this.themeRequest) this.setTheme({ mode: themeMode })
    } catch {
      // A disconnected Client retains its current mode until connection/reset.
    }
  }

  async toggleTheme() {
    const { mode, saving } = this.state.theme
    if (saving) return
    ++this.themeRequest
    const themeMode = mode === 'host' ? 'watercolor' : 'host'
    this.setTheme({ mode: themeMode, saving: true })
    try {
      const saved = await this.call('config/update', { themeMode }, this.lifetime.signal)
      this.setTheme({ mode: saved.themeMode, saving: false })
    } catch (error) {
      this.setTheme({ mode, saving: false })
      this.set({ error: messageOf(error) })
    }
  }

  connect() {
    const warn = (event: BeforeUnloadEvent) => {
      // A draft can still be flushing after the user switches nodes.
      if ([...this.reviews.values()].some(draft => draft.snapshot().dirty)) {
        event.preventDefault()
        event.returnValue = true
      }
    }
    globalThis.addEventListener?.('beforeunload', warn)
    let source: EventSource | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    if (typeof EventSource !== 'undefined') {
      this.set({ connection: 'connecting' })
      try {
        source = new EventSource(eventsPath)
        source.onopen = () => {
          this.set({ connection: 'online' })
          void this.refresh()
        }
        source.onerror = () => this.set({ connection: 'connecting' })
        source.addEventListener('learnbranch', (event: MessageEvent<string>) => {
          try {
            if (!LearnBranchEventSchema.safeParse(JSON.parse(event.data)).success) return
          } catch { return }
          clearTimeout(timer)
          timer = setTimeout(() => void this.refresh(), 100)
        })
      } catch {
        this.set({ connection: 'offline' })
      }
    }
    return () => {
      globalThis.removeEventListener?.('beforeunload', warn)
      this.lifetime.abort()
      for (const draft of this.reviews.values()) draft.cancelGeneration()
      this.read?.abort()
      clearTimeout(timer)
      source?.close()
    }
  }

  async refresh() {
    if (this.lifetime.signal.aborted) return
    this.read?.abort()
    this.read = new AbortController()
    const { signal } = this.read
    this.set({ loading: true, error: undefined })
    try {
      const { trees } = await this.call('tree/list', { includeArchived: true }, signal)
      if (signal.aborted) return
      const { treeId, archived } = this.state
      const selected = trees.find(t => t.id === treeId) ?? trees.find(t => (t.status === 'archived') === archived)
      const tree = selected ? (await this.call('tree/get', { treeId: selected.id }, signal)).tree : undefined
      if (signal.aborted) return
      const node = this.state.nodeId
      this.set({
        trees, tree, treeId: tree?.id, loading: false,
        fullMap: this.state.fullMap ?? !!tree,
        nodeId: tree && node && Object.hasOwn(tree.nodes, node) ? node : tree?.rootNodeId,
      })
    } catch (error) {
      if (!signal.aborted) this.set({ loading: false, error: messageOf(error) })
    }
  }

  selectTree(treeId?: string) {
    this.set({ treeId, tree: undefined, nodeId: undefined, mode: 'explore', fullMap: true, outline: false, notice: undefined })
    void this.refresh()
  }

  selectNode(nodeId: string) { this.set({ nodeId }) }

  review(node: LearningNode) {
    const key = JSON.stringify([node.treeId, node.id])
    let draft = this.reviews.get(key)
    if (!draft) {
      draft = new ReviewDraft(this, node)
      this.reviews.set(key, draft)
    }
    return draft
  }

  clip(source: NoteClip) {
    const tree = this.state.tree
    const node = tree && Object.values(tree.nodes).find(item => item.sessionId === source.sessionId)
    if (!node || tree?.status === 'archived') {
      this.set({ modal: { kind: 'clip', source } })
      return
    }
    void this.clipInto(source, node).catch(error => this.set({ clipResult: { error: true, text: messageOf(error) } }))
  }

  clipInto(source: NoteClip, node: LearningNode) {
    const next = this.clips.then(async () => {
      const markdown = 'excerpt' in source ? source.excerpt :
        (await this.call('note/readMessage', source, this.lifetime.signal)).markdown
      const added = await this.review(node).append(markdown)
      this.set({ clipResult: { text: node.shortTitle, duplicate: !added, target: { treeId: node.treeId, nodeId: node.id } } })
    })
    this.clips = next.catch(() => {})
    return next
  }

  // Clipping should leave the conversation in place. Only the explicit
  // follow-up action opens the exact destination, even across trees.
  async openClippedNote(missing: string) {
    const result = this.state.clipResult
    if (!result?.target) return
    const { treeId, nodeId } = result.target
    try {
      const tree = this.state.tree?.id === treeId ? this.state.tree
        : (await this.call('tree/get', { treeId }, this.lifetime.signal)).tree
      if (result !== this.state.clipResult || this.state.modal) return
      if (!tree.nodes[nodeId]) throw new Error(missing)
      this.read?.abort()
      this.set({ tree, treeId, nodeId, archived: tree.status === 'archived', loading: false, fullMap: false,
        mode: 'review', outline: false, notice: undefined, error: undefined, clipResult: undefined })
      this.showPanel?.()
    } catch (error) {
      if (result === this.state.clipResult) this.set({ clipResult: { error: true, text: messageOf(error) } })
    }
  }

  writeNote<T extends { tree: LearningTree }>(operation: () => Promise<T>) {
    return this.write(async () => {
      const result = await operation()
      this.accept(result.tree)
      return result
    })
  }

  promptForVault(error: unknown) {
    if (!(error instanceof RpcError) || error.code !== 'learnbranch/vault-not-configured') return false
    this.set({ modal: { kind: 'vault' }, error: undefined })
    return true
  }

  jump(nodeId: string) {
    if (this.state.tree?.nodes[nodeId]) this.set({ nodeId, mode: 'explore', modal: undefined, fullMap: false })
  }

  importFromChat(input: ChatImport) {
    return this.write(async signal => {
      const { tree, node } = await this.call('branch/importFromChat', input, signal)
      this.accept(tree, node.id)
      this.showPanel?.()
    })
  }

  organize(treeId: string, includeUnconfirmed: boolean) {
    return this.writeNote(() => this.call('export/organize', { treeId, includeUnconfirmed }, this.lifetime.signal))
  }

  async canvas(treeId: string) {
    const result = await this.writeNote(() => this.call('export/canvas', { treeId }, this.lifetime.signal))
    this.set({ notice: result.relativePath })
  }

  exportBranch(input: RequestFor<'export/subtree'>) {
    return this.write(async signal => {
      const result = await this.call('export/subtree', input, signal)
      this.set({ modal: undefined, notice: result.relativePath })
    })
  }

  deleteBranch(input: RequestFor<'branch/deleteSubtree'>) {
    return this.write(async signal => {
      const parent = this.state.tree?.nodes[input.nodeId]?.parentId
      const result = await this.call('branch/deleteSubtree', input, signal)
      for (const id of result.deletedNodeIds) {
        const key = JSON.stringify([input.treeId, id])
        this.reviews.get(key)?.discard()
        this.reviews.delete(key)
      }
      this.accept(result.tree)
      this.set({
        modal: undefined, nodeId: parent ?? result.tree.rootNodeId, mode: 'explore', notice: result.trashPath,
      })
    })
  }

  branch(parentNodeId = this.state.nodeId, defaults?: BranchDefaults) {
    const { treeId, fullMap, tree } = this.state
    if (treeId && tree && parentNodeId && Object.hasOwn(tree.nodes, parentNodeId) && tree.status !== 'archived') {
      this.set({ modal: { kind: 'branch', treeId, parentNodeId, defaults, fromMap: fullMap } })
    }
  }

  private accept(tree: LearningTree, nodeId?: string, fullMap = false) {
    this.read?.abort()
    const { id, status } = tree
    const row = summarizeTree(tree)
    const selected = !!nodeId || this.state.treeId === id
    this.set({
      trees: [row, ...this.state.trees.filter(t => t.id !== id)], loading: false, error: undefined,
      ...(selected && { tree, treeId: id, archived: status === 'archived' }),
      ...(nodeId && { nodeId, mode: 'explore', modal: undefined, fullMap, outline: false, notice: undefined }),
    })
    if (!selected) void this.refresh()
  }

  // Serialize local edits so a delayed metadata reply cannot replace a newer branch.
  private write<T>(task: (signal: AbortSignal) => Promise<T>) {
    const next = this.writes.then(() => task(this.lifetime.signal))
    this.writes = next.then(() => {}, () => {})
    return next
  }

  createTree(input: RequestFor<'tree/create'>) {
    return this.write(async signal => {
      const { tree } = await this.call('tree/create', input, signal)
      this.accept(tree, tree.rootNodeId)
    })
  }

  createBranch(input: RequestFor<'branch/create'>, fromMap = false) {
    return this.write(async signal => {
      const { tree, node } = await this.call('branch/create', input, signal)
      this.accept(tree, node.id, fromMap)
    })
  }

  setLink(input: RequestFor<'tree/setLink'>) {
    return this.writeNote(() => this.call('tree/setLink', input, this.lifetime.signal))
  }

  edit(input: RequestFor<'branch/updateMeta'>) {
    return this.write(async signal => {
      const { tree } = await this.call('branch/updateMeta', input, signal)
      this.accept(tree)
    }).catch(error => this.set({ error: messageOf(error) }))
  }

  archive(treeId: string, archived: boolean) {
    return this.write(async signal => {
      const { tree } = await this.call('tree/archive', { treeId, archived }, signal)
      this.accept(tree)
    }).catch(error => this.set({ error: messageOf(error) }))
  }
}

export function useView(store: TreeStore) {
  return useSyncExternalStore(store.subscribe, store.snapshot)
}
