import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { BookOpenText, Check, CodeXml, Eye, FilePenLine, GitCompareArrows, MessageSquarePlus, Plus, Save, Settings2, Sparkles } from 'lucide-react'
import { noteMetadata } from '../../shared/note.js'
import { LearningStatus, type LearningNode, type LearningTree } from '../../shared/types.js'
import { preorder } from '../../shared/tree.js'
import type { WidgetProps } from '../locales.js'
import { LiveBody, MarkdownBody, useRevealAddition } from './NoteBody.js'
import { ConflictPanel, NoteDiff, NoteStatus, PropertyChanges, Suggestion, UpdateNotice } from './NoteParts.js'
import { NoteSources, useNoteHistory } from './NoteSources.js'
import { useView } from '../store.js'

type Props = WidgetProps & { tree: LearningTree; node: LearningNode }
type NoteMode = 'live' | 'raw' | 'preview'
type ScrollPosition = { top: number; editorTop?: number; start?: number; end?: number }

function VaultLocation({ store, t }: WidgetProps) {
  const [path, setPath] = useState<string>()
  const editing = useView(store).modal?.kind === 'vault'
  useEffect(() => {
    if (editing) return
    const controller = new AbortController()
    const { signal } = controller
    void store.call('config/get', {}, signal).then(row => {
      if (!signal.aborted) setPath(row.vaultPath)
    }, () => { if (!signal.aborted) setPath('') })
    return () => controller.abort()
  }, [store, editing])
  return <div className="lb-note-destination">
    <span title={path}>{path === undefined ? t('loading') : path || t('notSet')}</span>
    <button className="lb-btn" onClick={() => store.set({ modal: { kind: 'vault' } })}>{t('vault')}</button>
  </div>
}

export function NoteReviewEditor({ store, t, tree, node }: Props) {
  const draft = store.review(node)
  const state = useSyncExternalStore(draft.subscribe, draft.snapshot)
  const [header, showHeader] = useState(false)
  const [options, configure] = useState(false)
  const settingsId = useId()
  const scroll = useRef<HTMLDivElement>(null)
  const [tab, selectTab] = useState<NoteMode>('live')
  const positions = useRef(new Map<NoteMode | 'changes', ScrollPosition>())
  const fraction = useRef(0)
  const settingsButton = useRef<HTMLButtonElement>(null)
  const [reading, displaySource] = useState(false)
  const [comparing, compare] = useState(false)
  const sources = useNoteHistory(store, node)
  useLayoutEffect(() => draft.open(), [draft])
  const mode = comparing ? 'changes' : tab
  function rememberPosition() {
    const el = scroll.current
    if (!el || options) return
    const editor = el.querySelector<HTMLTextAreaElement>('textarea.lb-source')
    positions.current.set(mode, {
      top: el.scrollTop, editorTop: editor?.scrollTop,
      start: editor?.selectionStart, end: editor?.selectionEnd,
    })
    if (!comparing) {
      const source = editor ?? el
      fraction.current = source.scrollTop / Math.max(1, source.scrollHeight - source.clientHeight)
    }
  }
  function changeMode(next: NoteMode | 'changes') {
    rememberPosition()
    configure(false)
    compare(next === 'changes')
    if (next !== 'changes') selectTab(next)
  }
  useLayoutEffect(() => {
    const el = scroll.current
    if (!el) return
    if (options) { el.scrollTop = 0; return }
    const position = positions.current.get(mode)
    const editor = el.querySelector<HTMLTextAreaElement>('textarea.lb-source')
    el.scrollTop = position?.top ?? (editor || mode === 'changes' ? 0 : fraction.current * (el.scrollHeight - el.clientHeight))
    if (editor) {
      if (position?.start !== undefined) editor.setSelectionRange(position.start, position.end ?? position.start)
      editor.scrollTop = position?.editorTop ?? fraction.current * (editor.scrollHeight - editor.clientHeight)
    }
  }, [options, mode])
  useRevealAddition(scroll, state)
  const { markdown, error, busy, proposal, generating, generationError } = state
  const locked = tree.status === 'archived'
  const learningStatus = state.learningStatus ?? node.learningStatus
  const unchanged = draft.unchanged()
  const prior = unchanged ? node.confirmedNote : undefined
  const metadata = noteMetadata(tree, { ...node, learningStatus },
    prior?.revision ?? (node.confirmedNote?.revision ?? 0) + 1, prior?.confirmedAt ?? new Date().toISOString())
  const modes = [
    { label: 'live', Icon: FilePenLine }, { label: 'raw', Icon: CodeXml }, { label: 'preview', Icon: Eye },
  ] as const

  return <section className="lb-notebook" aria-label={t('knowledge')} data-reading={reading}>
    <div className="lb-note-navigation">
      <select className="lb-control" aria-label={t('availableNodes')} value={node.id} onChange={e => store.selectNode(e.target.value)}>
        {preorder(tree).map(({ node: item, depth }) => <option key={item.id} value={item.id}>
          {'　'.repeat(depth)}{item.shortTitle}
        </option>)}
      </select>
      <button className="lb-btn" onClick={() => displaySource(!reading)}>{t(reading ? 'writing' : 'original')}</button>
    </div>
    <div className="lb-note-columns">
      <NoteSources t={t} store={store} node={node} draft={draft} state={state} locked={locked} sources={sources}
        onWrite={() => { displaySource(false); changeMode(tab) }}/>
      <section className="lb-note-paper" aria-label={t('writing')}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape' && (options || comparing) && !e.defaultPrevented) {
            e.preventDefault()
            if (options) { configure(false); settingsButton.current?.focus() }
            else changeMode(tab)
          }
          if ((e.ctrlKey || e.metaKey) && e.key === 's') {
            e.preventDefault()
            if (!busy && !locked && state.dirty) void draft.save()
          }
        }}>
        {!state.loaded ? <div className="lb-empty" role="status">{error ?? t('loading')}
          {error && <button className="lb-btn" onClick={() => void draft.load()}>{t('retry')}</button>}
        </div> : <>
          <header className="lb-note-subhead">
            <strong><BookOpenText/>{t('writing')}</strong>
            <div className="lb-note-modes" role="group" aria-label={t('reviewMode')}>
              {modes.map(({ label, Icon }) => <button className="lb-btn" key={label} aria-label={t(label)}
                aria-pressed={!comparing && tab === label} title={t(label)} onClick={() => changeMode(label)}><Icon/><span>{t(label)}</span></button>)}
            </div>
          </header>
          <div className="lb-note-top">
            <h2 title={node.shortTitle}>{node.shortTitle}</h2>
            <div className="lb-review-bar lb-note-actions">
              <button className="lb-btn" disabled={locked || !!busy || !!proposal || !!generating} title={t('latest')} onClick={() => void draft.extract('latest')}>
                <MessageSquarePlus/>{t('quickLatest')}</button>
              <button className="lb-btn" disabled={locked || !!busy || !!proposal || !!generating} onClick={() => void draft.extract('summarize')}>
                <Sparkles/>{t('summarize')}</button>
              <button className="lb-btn lb-save-button" aria-label={t('save')} title={t('save')} disabled={locked || !!busy || !state.dirty}
                onClick={() => void draft.save()}><Save/></button>
              <button className="lb-btn lb-note-settings" ref={settingsButton} title={t('noteSettings')} aria-label={t('noteSettings')}
                aria-expanded={options} aria-controls={settingsId} onClick={() => { rememberPosition(); configure(!options) }}><Settings2/></button>
            </div>
          </div>
          {error && <div className="lb-error" role="alert">{error}</div>}
          {generationError && <div className="lb-error" role="alert">{generationError}</div>}
          <PropertyChanges draft={draft} t={t}/>
          <div className="lb-note-scroll" ref={scroll}>
            {options && <div id={settingsId} className="lb-review-bar lb-note-config" role="group" aria-label={t('noteSettings')}>
              <label>{t('filename')}<input className="lb-control" value={state.fileName} disabled={locked || !!busy}
                onChange={event => draft.set({ fileName: event.target.value, manualName: true })}/></label>
              <label>{t('mastery')}<select className="lb-control" value={learningStatus} disabled={locked || !!busy}
                onChange={e => draft.set({ learningStatus: LearningStatus.parse(e.target.value) })}>
                {LearningStatus.options.map(status => <option key={status} value={status}>{t(status)}</option>)}
              </select></label>
              <VaultLocation store={store} t={t}/>
              <label><input type="checkbox" checked={header} onChange={event => showHeader(event.target.checked)}/>{t('frontmatter')}</label>
              {header && <pre className="lb-frontmatter">{['---', ...Object.entries(metadata).map(([key, value]) =>
                key + ': ' + JSON.stringify(value)), '---'].join('\n')}</pre>}
            </div>}
            <UpdateNotice state={state} draft={draft} node={node} t={t} completed={sources.history?.completed} locked={locked}/>
            <ConflictPanel t={t} state={state} draft={draft}/>
            {proposal && <Suggestion t={t} draft={draft} proposal={proposal} markdown={markdown} busy={!!busy}/>}
            {comparing && <NoteDiff t={t} before={state.confirmedMarkdown ?? ''} after={markdown}/>}
            {!comparing && tab === 'live' && <LiveBody value={markdown} disabled={locked || busy === 'confirm' || busy === 'loading'} t={t} onEdit={text => draft.edit(text)}/>}
            {!comparing && tab === 'raw' && <textarea className="lb-source" aria-label={t('source')} placeholder={t('pickFromChat')} spellCheck={false}
              disabled={locked || busy === 'confirm' || busy === 'loading'} value={markdown} onChange={e => draft.edit(e.target.value)}/>}
            {!comparing && tab === 'preview' && <article className="lb-preview" aria-label={t('preview')}><MarkdownBody value={markdown}/></article>}
          </div>
          <footer className="lb-note-foot">
            <NoteStatus state={state} t={t} node={node} draft={draft}/>
            {state.confirmedMarkdown !== undefined && <button className="lb-btn lb-compare" aria-pressed={comparing}
              onClick={() => changeMode(comparing ? tab : 'changes')}><GitCompareArrows/>{t(comparing ? 'returnNote' : 'compareNote')}</button>}
            <button className="lb-btn lb-primary" title={unchanged ? t('noChanges') : undefined}
              disabled={locked || !!busy || !!proposal || !markdown.trim() || !!state.conflict || !!generating || unchanged}
              onClick={() => void draft.confirm()}><Check/>{t('confirm')}</button>
          </footer>
        </>}
      </section>
    </div>
  </section>
}

export function NoteIndex({ store, tree, node, t }: Props) {
  return <aside className="lb-note-index" aria-label={t('availableNodes')}>
    <strong>{t('trees')} · {Object.keys(tree.nodes).length} {t('nodes')}</strong>
    <div className="lb-note-entries">
      {preorder(tree).map(({ node: item, depth }) => <button className="lb-btn" data-node={item.id}
        data-state={item.learningStatus} key={item.id} aria-pressed={node.id === item.id}
        style={{ paddingInlineStart: 9 + Math.min(depth, 5) * 10 }} onClick={() => store.selectNode(item.id)}>
        <span className="lb-mark-dot"/><span>{item.shortTitle}<small data-outdated={item.reviewStatus === 'outdated'}>
          {t(item.reviewStatus)}{item.confirmedNote && ' · v' + item.confirmedNote.revision}
        </small></span>
      </button>)}
    </div>
    <div className="lb-context">
      <button className="lb-btn lb-primary" disabled={tree.status === 'archived'} onClick={() => store.branch()}>
        <Plus size={15}/>{t('boardBranch')}
      </button>
    </div>
  </aside>
}
