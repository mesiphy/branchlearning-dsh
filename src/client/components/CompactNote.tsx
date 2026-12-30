import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Check, FilePenLine, MessageSquarePlus, Sparkles } from 'lucide-react'
import { LiveBody, useRevealAddition } from './NoteBody.js'
import type { LearningNode, LearningTree } from '../../shared/types.js'
import type { WidgetProps } from '../locales.js'
import { NoteStatus, PropertyChanges, Suggestion, UpdateNotice } from './NoteParts.js'
import { useNoteHistory } from './NoteSources.js'

type Props = WidgetProps & { node: LearningNode; tree: LearningTree }

export function CompactNote({ store, t, tree, node }: Props) {
  const draft = store.review(node)
  const state = useSyncExternalStore(draft.subscribe, draft.snapshot)
  const [raw, showSource] = useState(false)
  const scroll = useRef<HTMLDivElement>(null)
  useRevealAddition(scroll, state)
  const sources = useNoteHistory(store, node, !!node.confirmedNote)
  useEffect(() => draft.open(), [draft])
  const { markdown, error, busy, conflict, proposal, generating, generationError } = state
  const locked = tree.status === 'archived'
  const unchanged = draft.unchanged()
  const expand = () => store.set({ mode: 'review', fullMap: false })
  if (!state.loaded) return <div className="lb-detail-body" role="status">
    {error ?? t('loading')}
    {error && <button className="lb-btn" onClick={() => void draft.load()}>{t('retry')}</button>}
  </div>
  return <>
    <div className="lb-detail-body lb-quick-note" ref={scroll} onKeyDown={e => {
      if (!e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault()
        if (!busy && !locked && state.dirty) void draft.save()
      }
    }}>
      <div className="lb-quick-tools">
        <button className="lb-btn" disabled={!!busy || locked || !!proposal || !!generating} onClick={() => void draft.extract('latest')}>
          <MessageSquarePlus size={14}/>{t('quickLatest')}
        </button>
        <button className="lb-btn" disabled={!!busy || locked || !!proposal || !!generating} onClick={() => void draft.extract('summarize')}>
          <Sparkles size={14}/>{t('quickAI')}
        </button>
        <button className="lb-btn" aria-pressed={raw} onClick={() => showSource(!raw)}>{t(raw ? 'live' : 'raw')}</button>
      </div>
      {error && <p role="alert" className="lb-error">{error}</p>}
      {generationError && <p role="alert" className="lb-error">{generationError}</p>}
      {conflict && <button className="lb-btn lb-conflict" onClick={expand}>{t('conflict')} · {t('openNotes')}</button>}
      <UpdateNotice state={state} draft={draft} node={node} t={t} completed={sources.history?.completed} locked={locked}/>
      {proposal && <Suggestion t={t} draft={draft} proposal={proposal} markdown={markdown} busy={!!busy}/>}
      {!markdown && !proposal && <small className="lb-muted">{t('quickBlank')}</small>}
      {raw ? <textarea className="lb-quick-source" value={markdown} placeholder={t('quickEdit')} aria-label={t('source')}
        disabled={locked || busy === 'confirm'} onChange={e => draft.edit(e.target.value)}/> :
        <LiveBody t={t} value={markdown} disabled={locked || busy === 'confirm'} onEdit={text => draft.edit(text)}/>}
    </div>
    <div className="lb-quick-status">
      <PropertyChanges t={t} draft={draft}/>
      <NoteStatus t={t} draft={draft} state={state} node={node}/>
    </div>
    <footer className="lb-detail-end lb-quick-end">
      <button className="lb-btn lb-outline-action" onClick={expand}><FilePenLine size={15}/>{t('openNotes')}</button>
      <button className="lb-btn lb-primary" title={unchanged ? t('noChanges') : undefined}
        disabled={locked || !markdown.trim() || !!busy || !!proposal || !!conflict || !!generating || unchanged}
        onClick={() => void draft.confirm()}><Check size={16}/>{t('confirm')}</button>
    </footer>
  </>
}
