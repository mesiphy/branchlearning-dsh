import { titleState } from './titleState.js'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import { FilePenLine, Maximize2, Minimize2, PanelLeft, PanelRight, Plus } from 'lucide-react'
import { preorder } from '../../shared/tree.js'
import { LearningStatus, type LearningNode, type LearningTree } from '../../shared/types.js'
import { ancestors } from '../graph/layout.js'
import type { WidgetProps } from '../locales.js'
import type { ClientConfig } from '../panel.js'
import type { SessionAccess } from '../session.js'
import { useThemeAttributes } from '../theme.js'
import { ThemeToggle } from './ThemeToggle.js'
import { useView } from '../store.js'
import { EmbeddedNodeChat } from './EmbeddedNodeChat.js'
import { BoardHeader } from './BoardHeader.js'
import { FullMapView } from './FullMapView.js'
import { GraphNavigator } from './GraphNavigator.js'
import { NoteIndex, NoteReviewEditor } from './NoteReviewEditor.js'
import { TreeListSidebar } from './TreeListSidebar.js'

type PanelProps = WidgetProps & PropsRenderSlots<'learnbranch.conversation'> & {
  access: SessionAccess
  config: ClientConfig
}

function Metadata({ t, store, node, tree }: WidgetProps & { node: LearningNode; tree: LearningTree }) {
  const [draft, setDraft] = useState<string>()
  const before = useRef<string>(undefined)
  const ids = { treeId: tree.id, nodeId: node.id }
  return <div className="lb-meta">
    <input className="lb-control" aria-label={t('shortTitle')} value={draft ?? node.shortTitle} maxLength={60}
      onFocus={() => { before.current = node.shortTitle; setDraft(node.shortTitle) }}
      onChange={event => setDraft(event.target.value)}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Escape') before.current = undefined
        if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur()
      }} onBlur={event => {
        const shortTitle = event.target.value.trim()
        if (before.current !== undefined && shortTitle && shortTitle !== before.current) {
          void store.edit({ ...ids, shortTitle })
        }
        setDraft(undefined)
      }} />
    <span className="lb-tag">{t(node.questionType)}</span>
    <select className="lb-control" aria-label={t('mastery')} value={node.learningStatus}
      onChange={event => void store.edit({ ...ids, learningStatus: LearningStatus.parse(event.target.value) })}>
      {LearningStatus.options.map(status => <option key={status} value={status}>{t(status)}</option>)}
    </select>
    {node.excerpt && <details className="lb-quote"><summary>{t('quote')}</summary>{node.excerpt}</details>}
  </div>
}

export function LearnBranchPanel({ store, access, config, t, ...slots }: PanelProps) {
  const view = useView(store)
  const { tree, nodeId, focus, mode } = view
  const panel = useRef<HTMLElement>(null)
  const leftTrigger = useRef<HTMLButtonElement>(null)
  const rightTrigger = useRef<HTMLButtonElement>(null)
  const [narrow, setNarrow] = useState(false)
  const [drawer, setDrawer] = useState<'left' | 'right'>()
  const left = narrow ? drawer === 'left' : view.left
  const right = narrow ? drawer === 'right' : view.right
  function toggle(side: 'left' | 'right') {
    if (narrow) setDrawer(drawer === side && !focus ? undefined : side)
    store.set(narrow ? { focus: false } : { [side]: focus || !view[side], focus: false })
  }
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setNarrow(entry.contentRect.width < 760)
    })
    observer.observe(panel.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => setDrawer(undefined), [tree?.id, mode, narrow, view.fullMap])
  useLayoutEffect(() => {
    if (!narrow || !drawer || view.fullMap) return
    const element = panel.current!
    const trigger = drawer === 'left' ? leftTrigger.current : rightTrigger.current
    const first = drawer === 'left' ? '.lb-columns .lb-side :is(input[type=search],button:not(:disabled))' : '.lb-graph button:not(:disabled)'
    element.querySelector<HTMLElement>(first)?.focus({ preventScroll: true })
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || store.snapshot().modal) return
      event.preventDefault()
      event.stopPropagation()
      setDrawer(undefined)
    }
    element.ownerDocument.addEventListener('keydown', escape)
    return () => {
      element.ownerDocument.removeEventListener('keydown', escape)
      if (trigger?.isConnected && !store.snapshot().modal) trigger.focus({ preventScroll: true })
    }
  }, [narrow, drawer, store, view.fullMap])
  const node = tree && nodeId ? tree.nodes[nodeId] : undefined
  const theme = useThemeAttributes(store)
  useEffect(() => {
    void store.refresh()
    return () => store.set({ modal: undefined })
  }, [store])

  const chat = node && <EmbeddedNodeChat key={node.sessionId} access={access} t={t} node={node}
    SessionProvider={slots.SessionProvider} renderSlot={slots.renderSlot} />
  if (view.fullMap && tree && node) return <section ref={panel} data-narrow={narrow} {...theme} className="lb-workspace">
    <FullMapView key={tree.id} t={t} store={store} tree={tree} node={node} chat={chat} config={config} />
  </section>

  if (mode === 'review' && tree && node) return <section ref={panel} data-narrow={narrow} {...theme} className="lb-workspace">
    <BoardHeader t={t} store={store} config={config} tree={tree} node={node}/>
    {view.error && <div role="alert" className="lb-error">{view.error}</div>}
    {view.notice && <div className="lb-notice" role="status">{view.notice}</div>}
    <div className="lb-columns lb-note-workspace">
      <NoteIndex node={node} tree={tree} store={store} t={t}/>
      <NoteReviewEditor key={node.id} node={node} tree={tree} store={store} t={t}/>
    </div>
  </section>

  return <section ref={panel} data-narrow={narrow} {...theme} className="lb-workspace">
    {tree && node && <BoardHeader t={t} store={store} config={config} tree={tree} node={node}/>}
    <header className="lb-toolbar lb-context">
      <button ref={leftTrigger} className="lb-btn lb-toggle-left" aria-label={t(tree ? 'availableNodes' : 'toggleLeft')} aria-expanded={!focus && left} aria-pressed={!focus && left}
        onClick={() => toggle('left')}><PanelLeft size={16}/></button>
      {tree && node ? <>
        <nav aria-label={t('path')}>{ancestors(tree, node.id).map(item =>
          <button key={item.id} {...titleState(item.titleSource)} className="lb-btn" aria-current={item.id === node.id ? 'page' : undefined}
            onClick={() => store.selectNode(item.id)}>{item.shortTitle}</button>)}</nav>
        {node.reviewStatus !== 'exploring' && <span className="lb-tag" data-outdated={node.reviewStatus === 'outdated'}>{t(node.reviewStatus)}</span>}
        <button className="lb-btn lb-change-mode" onClick={() => store.set({ mode: 'review' })}>
          <FilePenLine size={15}/>{t('review')}
        </button>
        <button className="lb-btn lb-primary" disabled={tree.status === 'archived'}
          onClick={() => store.branch()}><Plus size={15}/>{t('boardBranch')}</button>
        <button className="lb-btn lb-focus-mode" aria-pressed={focus} title={t(focus ? 'expand' : 'focus')}
          aria-label={t(focus ? 'expand' : 'focus')} onClick={() => { setDrawer(undefined); store.set({ focus: !focus }) }}>
          {focus ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}
        </button>
      </> : <><strong>{t('title')}</strong><ThemeToggle store={store} t={t} /></>}
      {tree && <button ref={rightTrigger} className="lb-btn lb-toggle-right" title={t('toggleRight')} aria-label={t('toggleRight')} aria-expanded={!focus && right} aria-pressed={!focus && right}
        onClick={() => toggle('right')}><PanelRight size={16}/></button>}
    </header>
    {view.error && <div className="lb-error" role="alert">{view.error}
      <button className="lb-btn" onClick={() => void store.refresh()}>{t('retry')}</button>
    </div>}
    {view.notice && <div className="lb-notice" role="status">{view.notice}</div>}
    <div className="lb-columns">
      {!focus && left && (tree ? <aside className="lb-side lb-node-index" aria-label={t('availableNodes')}>
        <strong>{t('trees')} · {Object.keys(tree.nodes).length} {t('nodes')}</strong>
        {preorder(tree).map(({ node: item, depth }) => <button className="lb-btn" data-node={item.id}
          data-state={item.learningStatus} key={item.id} aria-pressed={nodeId === item.id}
          style={{ paddingInlineStart: 8 + Math.min(depth, 5) * 12 }}
          onClick={() => { store.selectNode(item.id); setDrawer(undefined) }}>
          <span className="lb-mark-dot"/><span {...titleState(item.titleSource)}>{item.shortTitle}</span>
        </button>)}
      </aside> : <TreeListSidebar t={t} store={store} config={config} />)}
      {narrow && !focus && drawer && <button className="lb-shade" aria-label={t('closeDrawer')} tabIndex={-1}
        onClick={() => setDrawer(undefined)} />}
      <main className="lb-main" inert={narrow && !!drawer && !focus}>
        {node && tree ? <>
            <Metadata key={node.id} node={node} tree={tree} t={t} store={store} />
            {node.injectedParentNoteRev && <details className="lb-recall">
              <summary>{t('recall')}（v{node.injectedParentNoteRev}）</summary>
              {node.parentId && tree.nodes[node.parentId]?.shortTitle}
            </details>}
            {chat}
        </> : <div className="lb-empty lb-start">
          <h2>{t(view.loading ? 'loading' : 'empty')}</h2>
          {!view.loading && <button className="lb-btn lb-primary" onClick={() => store.set({ modal: { kind: 'tree' } })}><Plus size={16}/>{t('newTree')}</button>}
        </div>}
      </main>
      {!focus && right && tree && <GraphNavigator store={store} t={t} />}
    </div>
  </section>
}
