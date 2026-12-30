import { useEffect, useRef, useState } from 'react'
import { MessagesSquare, Plus, Quote, Sparkles } from 'lucide-react'
import type { LearningNode } from '../../shared/types.js'
import type { NoteTurn, ResponseFor } from '../../shared/rpc-contract.js'
import type { WidgetProps } from '../locales.js'
import type { DraftState, ReviewDraft } from '../review.js'
import { MarkdownBody } from './NoteBody.js'

type SourceProps = WidgetProps & { node: LearningNode; draft: ReviewDraft; state: DraftState; locked: boolean; onWrite: () => void }

type AnswerProps = Pick<SourceProps, 't' | 'draft' | 'state' | 'locked' | 'onWrite'> & NoteTurn['answers'][number]

function Answer({ t, draft, state, locked, markdown, messageId, onWrite }: AnswerProps) {
  const text = useRef<HTMLDivElement>(null)
  const [selection, select] = useState('')
  useEffect(() => {
    const el = text.current!
    const doc = el.ownerDocument
    const update = () => {
      const s = doc.getSelection()
      select(s && !s.isCollapsed && el.contains(s.anchorNode) && el.contains(s.focusNode) ? s.toString().trim() : '')
    }
    doc.addEventListener('selectionchange', update)
    return () => doc.removeEventListener('selectionchange', update)
  }, [])
  return <div className="lb-source-answer">
    <div className="lb-preview" ref={text}><MarkdownBody value={markdown}/></div>
    {!locked && <div className="lb-answer-actions">
      <button className="lb-btn" disabled={!!state.busy}
        onPointerDown={e => { if (selection) e.preventDefault() }}
        onClick={() => {
          void draft.append(selection ? selection.split('\n').map(line => '> ' + line).join('\n') : markdown)
            .catch(error => draft.set({ error: String(error) }))
          text.current?.ownerDocument.getSelection()?.removeAllRanges()
          onWrite()
        }}>
        {selection ? <Quote/> : <Plus/>}{t(selection ? 'quotePart' : 'addAnswer')}
      </button>
      <button className="lb-btn" disabled={!!state.busy || !!state.proposal || !!state.generating}
        onClick={() => { onWrite(); void draft.extract('summarize', messageId) }}><Sparkles/>{t('refineOne')}</button>
    </div>}
  </div>
}

export function useNoteHistory(store: WidgetProps['store'], node: LearningNode, enabled = true) {
  const [history, setHistory] = useState<ResponseFor<'note/sources'>>()
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  const { treeId, id: nodeId, lastCompletedSeq } = node
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const { signal } = controller
    setFailed(false)
    void store.call('note/sources', { treeId, nodeId }, signal).then(result => {
      if (!signal.aborted) setHistory(result)
    }, () => { if (!signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [attempt, treeId, nodeId, store, lastCompletedSeq, enabled])
  return { history, failed, refresh: () => retry(n => n + 1) }
}

export function NoteSources({ t, store, node, draft, state, locked, onWrite, sources }: SourceProps & {
  sources: ReturnType<typeof useNoteHistory>
}) {
  const { history, failed, refresh } = sources
  const nodeId = node.id
  const synced = node.confirmedNote?.lastSyncedTurn ?? 0
  const [onlyNew, filter] = useState(false)
  const pending = !!node.confirmedNote && !!history && history.completed > synced
  const filterNew = onlyNew && pending
  return <section className="lb-note-sources" aria-label={t('original')}>
    <header className="lb-note-subhead"><strong><MessagesSquare/>{t('original')}</strong>
      {pending ? <button className="lb-btn" aria-pressed={filterNew} onClick={() => filter(!filterNew)}>
        {t(filterNew ? 'showAllTurns' : 'onlyNew')}
      </button> : <button className="lb-btn" onClick={() => store.jump(nodeId)}>{t('openNode')}</button>}
    </header>
    <div className="lb-turns">
      {failed ? <><p className="lb-source-question">{node.initialPrompt}</p><p className="lb-muted">{t('missingSession')}</p>
        <button className="lb-btn" onClick={refresh}>{t('retry')}</button></>
        : !history ? <p role="status">{t('loading')}</p> : !history.turns.length ?
          <><p className="lb-source-question">{node.initialPrompt}</p><p className="lb-muted">{t('noTranscript')}</p></>
          : history.turns.filter(turn => !filterNew || turn.number > synced).map(turn => <section key={turn.number} className="lb-turn">
            <div className="lb-turn-index">{t('turnLabel', { count: turn.number })}
              {!turn.complete ? <span>{t('ongoing')}</span> : !!node.confirmedNote && turn.number > synced && <span>{t('newTurn')}</span>}
            </div>
            {(turn.question || turn.number === 1) && <div className="lb-source-question">
              <MarkdownBody value={turn.question || node.initialPrompt}/>
            </div>}
            {turn.answers.map(answer => <Answer key={answer.messageId} {...answer} t={t} state={state} draft={draft} locked={locked || !state.loaded} onWrite={onWrite}/>)}
          </section>)}
    </div>
  </section>
}
