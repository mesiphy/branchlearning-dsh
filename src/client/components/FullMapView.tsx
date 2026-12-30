import { Columns3, CornerDownRight, FoldHorizontal, Rows3, Route, Search, UnfoldHorizontal, Plus, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { preorder } from '../../shared/tree.js'
import { LearningStatus, ReviewStatus, type LearningMapDraft, type LearningNode, type LearningTree } from '../../shared/types.js'
import { cardNumbers, matchingNodes, readBoard, relations, settingsKey, studyRoute } from '../graph/board.js'
import { ancestors } from '../graph/layout.js'
import type { WidgetProps } from '../locales.js'
import type { ClientConfig } from '../panel.js'
import { messageOf, useView } from '../store.js'
import { BoardDetails, Status, statusOrder, type Inspector } from './BoardDetails.js'
import { BoardHeader } from './BoardHeader.js'
import { KnowledgeCanvas } from './KnowledgeCanvas.js'

interface FullMapProps extends WidgetProps {
  tree: LearningTree; node: LearningNode; chat: ReactNode; config: ClientConfig
}

export function FullMapView({ t, store, tree, node, chat, config }: FullMapProps) {
  const { notice, error, outline } = useView(store)
  const [query, search] = useState('')
  const [review, filterReview] = useState('')
  const [mastery, filterMastery] = useState('')
  const [searching, showSearch] = useState(false)
  const [inspector, inspect] = useState<Inspector>()
  const [selectedLink, highlightLink] = useState<string>()
  const [arrange, setArrange] = useState(0)
  const [prefs, changePrefs] = useState(() => readBoard(tree.id))
  const [plan, setPlan] = useState<LearningMapDraft>()
  const root = useRef<HTMLDivElement>(null)
  const lastTree = useRef(tree)
  const input = useRef<HTMLInputElement>(null)
  const numbers = useMemo(() => cardNumbers(tree), [tree])
  const rows = useMemo(() => preorder(tree), [tree])
  const hits = useMemo(() => matchingNodes(tree, numbers, query, mastery, review), [tree, numbers, query, mastery, review])
  const matches = hits ? rows.filter(r => hits.has(r.node.id)) : rows
  const links = useMemo(() => relations(tree, node, plan), [tree, node, plan])
  const route = useMemo(() => inspector === 'reviewRoute' ? studyRoute(tree, plan) : undefined, [tree, plan, inspector])
  const { vertical, folded } = prefs
  const treeId = tree.id

  useEffect(() => {
    try { localStorage.setItem(settingsKey(treeId), JSON.stringify(prefs)) } catch { /* Session-only in restricted webviews. */ }
  }, [treeId, prefs])
  function clear() { search(''); filterReview(''); filterMastery(''); showSearch(false) }
  function exit() { inspect(undefined); highlightLink(undefined) }
  function showLink(a: string, b: string) {
    const from = node.id === b ? b : a
    clear()
    store.selectNode(from)
    highlightLink(from === a ? b : a)
    inspect('cardLinks')
  }
  function revealLinkedNode(id: string) {
    // A chosen target can be hidden by a collapsed ancestor or the current filter.
    if (hits && !hits.has(id)) clear()
    unfold(id)
    highlightLink(id)
  }
  function unfold(id: string) {
    const path = new Set(ancestors(tree, id).map(n => n.id))
    if (folded.some(f => path.has(f))) changePrefs({ ...prefs, folded: folded.filter(f => !path.has(f)) })
  }
  function open(id: string) {
    highlightLink(undefined)
    if (route) { store.selectNode(id); return }
    if (inspector === 'cardTalk' && node.id === id) { store.jump(id); return }
    if (hits && !hits.has(id)) clear()
    unfold(id)
    store.selectNode(id)
    inspect('cardTalk')
  }
  function foldAll() {
    if (folded.length) { changePrefs({ ...prefs, folded: [] }); return }
    const parents = new Set(rows.flatMap(({ node }) => node.parentId ? [node.parentId] : []))
    parents.delete(tree.rootNodeId)
    if (!parents.size) parents.add(tree.rootNodeId)
    const chain = ancestors(tree, node.id)
    const next = chain.find(n => parents.has(n.id))
    if (next) store.selectNode(next.id)
    changePrefs({ ...prefs, folded: [...parents] })
  }

  useEffect(() => {
    if (!tree.latestSummaryFile) return
    const controller = new AbortController()
    const { signal } = controller
    void store.call('tree/studyPlan', { treeId }, signal).then(({ plan }) => {
      if (!signal.aborted) setPlan(plan ?? undefined)
    }, e => {
      if (!signal.aborted) store.set({ error: messageOf(e) })
    })
    return () => controller.abort()
  }, [store, treeId, tree.latestSummaryFile, numbers.size])

  useLayoutEffect(() => {
    const created = !Object.hasOwn(lastTree.current.nodes, node.id)
    lastTree.current = tree
    if (created) {
      clear()
      inspect('cardTalk')
    } else if (hits && !hits.has(node.id)) {
      const first = rows.find(({ node: item }) => hits.has(item.id))
      if (first) store.selectNode(first.node.id)
      exit()
    }
  }, [tree, node.id, hits, rows, store])

  // A selection can come from a search, another DSH window or a new branch.
  // On leaving a temporary view, never strand it inside a folded subtree.
  useLayoutEffect(() => {
    if (!folded.length || hits || route) return
    const parents = new Set(ancestors(tree, node.id).slice(0, -1).map(n => n.id))
    const valid = folded.filter(id => Object.hasOwn(tree.nodes, id) && !parents.has(id))
    if (valid.length !== folded.length) changePrefs(prev => ({ ...prev, folded: valid }))
  }, [tree, node.id, folded, hits, route])

  useEffect(() => {
    if (searching) input.current?.focus()
  }, [searching])
  useEffect(() => {
    const doc = root.current!.ownerDocument
    const esc = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented || store.snapshot().modal) return
      if (searching) clear()
      else if (inspector) {
        exit()
        const targets = root.current?.querySelectorAll<HTMLButtonElement>('button[data-node]')
        const trigger = Array.from(targets ?? []).find(b => b.dataset.node === node.id)
        trigger?.focus({ preventScroll: true })
      } else if (hits) clear()
    }
    doc.addEventListener('keydown', esc)
    return () => doc.removeEventListener('keydown', esc)
  }, [store, node.id, searching, inspector, hits])

  const legend = <div className="lb-board-legend" role="group" aria-label={t('mastery')}>
    <button className="lb-btn" aria-label={t('allNodes')} aria-pressed={!mastery} onClick={clear}>{rows.length} {t('nodes')}</button>
    {statusOrder.map(status => <button className="lb-btn" key={status} data-state={status} aria-pressed={mastery === status}
      onClick={() => {
        exit()
        const next = mastery === status ? '' : status
        filterMastery(next)
        const first = rows.find(r => r.node.learningStatus === next)
        if (first && !query && !review) store.selectNode(first.node.id)
      }}>
      <span className="lb-mark-dot"/>{t(status === 'uncertain' ? 'compactUncertain' : status)}
      <b>{rows.filter(r => r.node.learningStatus === status).length}</b>
    </button>)}
  </div>
  const reset = () => {
    changePrefs({ ...prefs, across: {}, down: {}, folded: [] })
    setArrange(n => n + 1)
  }
  const full = !outline && matches.length > 0
  return <div className="lb-full" ref={root}>
    <BoardHeader t={t} store={store} config={config} tree={tree} node={node} onArrange={reset} onView={exit}/>
    {notice && <div className="lb-notice" role="status">{notice}</div>}
    {error && <div className="lb-error" role="alert">{error}<button className="lb-btn" onClick={() => void store.refresh()}>{t('retry')}</button></div>}
    <div className="lb-board-body" data-inspecting={!!inspector}>
      <section className="lb-surface" aria-label={t('board')}>
        <div className="lb-tools">
          <div className="lb-control-row">
            <button className="lb-btn" aria-label={t('searchNodes')} title={t('searchNodes')} aria-pressed={searching || !!hits}
              onClick={() => { if (searching) clear(); else { exit(); showSearch(true) } }}><Search/></button>
            {!outline && <>
              <span className="lb-sep"/>
              <button className="lb-btn" aria-label={t('direction')} title={t('direction')}
                data-direction={vertical ? 'vertical' : 'horizontal'} onClick={() => changePrefs({ ...prefs, vertical: !vertical })}>
                {vertical ? <Rows3/> : <Columns3/>}<span>{t(vertical ? 'verticalBoard' : 'horizontalBoard')}</span>
              </button>
              <button className="lb-btn" onClick={foldAll} disabled={!!hits || !!route || rows.length < 2}
                aria-label={t(folded.length ? 'unfold' : 'fold')} title={t(folded.length ? 'unfold' : 'fold')}>
                {folded.length ? <UnfoldHorizontal/> : <FoldHorizontal/>}<span>{t(folded.length ? 'unfold' : 'fold')}</span>
              </button>
            </>}
          </div>
          <div className="lb-board-right">
            <button className="lb-btn lb-outline-action" aria-pressed={!!route} aria-label={t('reviewRoute')} title={t('reviewRoute')}
              onClick={() => {
                if (route) { exit(); unfold(node.id); return }
                clear()
                store.set({ nodeId: studyRoute(tree, plan)[0], outline: false })
                inspect('reviewRoute')
              }}>
              <Route/><span>{t('reviewRoute')}</span>
            </button>
            <button className="lb-btn lb-primary" disabled={tree.status === 'archived' || !matches.length} title={node.shortTitle}
              onClick={() => store.branch(node.id)}><Plus/>{t('boardBranch')}</button>
          </div>
        </div>
        {searching && <div className="lb-filters">
          <input className="lb-control" ref={input} type="search" value={query} aria-label={t('searchNodes')}
            placeholder={t('searchNodes')} onChange={e => search(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && matches.length) {
                const index = matches.findIndex(i => i.node.id === node.id)
                const target = matches[(index + 1) % matches.length]!.node
                store.selectNode(target.id)
              }
            }}/>
          <select className="lb-control" value={review} aria-label={t('reviewState')} onChange={e => filterReview(e.target.value)}>
            <option value="">{t('anyReview')}</option>
            {ReviewStatus.options.map(key => <option key={key} value={key}>{t(key)}</option>)}
          </select>
          <select className="lb-control" value={mastery} aria-label={t('mastery')} onChange={e => filterMastery(e.target.value)}>
            <option value="">{t('anyMastery')}</option>
            {LearningStatus.options.map(key => <option key={key} value={key}>{t(key)}</option>)}
          </select>
          <span role="status">{matches.length} {t('moreMatches')}</span>
          <button className="lb-btn" aria-label={t('clearSearch')} onClick={clear}><X size={16}/></button>
        </div>}
        {full ? <KnowledgeCanvas tree={tree} node={node} store={store} t={t} prefs={prefs} onPrefs={changePrefs}
          legend={legend} hits={hits} numbers={numbers} focused={!!inspector || !!hits} arrange={arrange}
          cross={inspector === 'cardLinks' ? links.all : undefined} route={route} onOpen={open} onClose={exit}
          onShowLink={showLink}/>
          : <>
            {!matches.length ? <div className="lb-empty">{t('noNodes')}<button className="lb-btn" onClick={clear}>{t('clearSearch')}</button></div> :
              <nav className="lb-outline" aria-label={t('outline')}>
                {matches.map(({ node: item, depth }) => <button className="lb-btn" key={item.id} data-node={item.id}
                  aria-pressed={item.id === node.id} data-match={!!hits?.has(item.id)}
                  style={{ paddingInlineStart: 12 + Math.min(depth, 6) * 15 }} onClick={() => open(item.id)}>
                  {depth > 0 && <CornerDownRight size={14}/>}<span className="lb-number">{numbers.get(item.id)}</span>
                  <strong>{item.shortTitle}</strong><small>{t(item.reviewStatus)}</small><Status t={t} value={item.learningStatus}/>
                </button>)}
              </nav>}
            <div className="lb-bottom">{legend}</div>
          </>}
      </section>
      {inspector && <BoardDetails t={t} store={store} tree={tree} node={node} number={numbers.get(node.id)!}
        links={links} tab={inspector} chat={chat} plan={plan} route={route ?? []} selectedLink={selectedLink} onLinkSaved={revealLinkedNode}
        onSelect={open} onTab={inspect} onClose={() => { unfold(node.id); exit() }}/>}
    </div>
  </div>
}
