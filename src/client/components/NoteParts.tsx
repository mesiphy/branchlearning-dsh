import { useEffect, useMemo, useRef, useState } from 'react'
import { diffLines } from 'diff'
import { Undo2 } from 'lucide-react'
import type { WidgetProps } from '../locales.js'
import type { LearningNode } from '../../shared/types.js'
import type { DraftState, Proposal, ReviewDraft } from '../review.js'
import { MarkdownBody } from './NoteBody.js'
import { planMerge } from '../note-content.js'

export function PropertyChanges({ draft, t }: Pick<WidgetProps, 't'> & { draft: ReviewDraft }) {
  const changes = draft.propertyChanges()
  if (!changes?.length) return null
  return <div className="lb-property-changes" role="status">
    <strong>{t(changes.some(([field]) => field === 'filename') ? 'willRename' : 'pendingSettings')}</strong>
    {changes.map(([field, previous, next]) => <div key={field}>
      <span>{t(field)}</span>
      <span>{field === 'mastery' || field === 'question' ? t(previous) : previous} → <b>{field === 'mastery' || field === 'question' ? t(next) : next}</b></span>
    </div>)}
  </div>
}

export function NoteStatus({ state, node, draft, t }: Pick<WidgetProps, 't'> & { node: LearningNode } & { state: DraftState; draft: ReviewDraft }) {
  const { busy, notice, dirty, error, generating } = state
  const pendingSettings = !!draft.propertyChanges()?.length
  return <div className="lb-save-state" role="status">
    {generating ? <>{t(generating === 'latest' ? 'loading' : 'generating')}
      <button className="lb-btn" onClick={() => draft.cancelGeneration()}>{t('cancel')}</button></> :
      busy ? t(busy === 'loading' ? 'loading' : 'saving')
      : dirty ? t('dirty') : pendingSettings ? t('settingsDirty') : notice === 'saved' ? t('autoSaved') : notice ? t(notice) : t(node.reviewStatus)}
    {dirty && error && <button className="lb-btn" onClick={() => void draft.save()}>{t('saveRetry')}</button>}
    {state.beforeApply !== undefined && !state.proposal && <button className="lb-btn" aria-label={t('undoNote')}
      title={t('undoNote')} disabled={!!busy} onClick={() => draft.undoApply()}><Undo2 size={14}/></button>}
  </div>
}


export function NoteDiff({ before, after, t, variant }: Pick<WidgetProps, 't'> & {
  before: string; after: string; variant?: 'disk' | 'properties'
}) {
  const diff = useMemo(() => diffLines(before, after, { timeout: 90, maxEditLength: 2500, ignoreNewlineAtEof: true }) ??
    [{ removed: true, added: false, value: before }, { removed: false, added: true, value: after }], [before, after])
  if (before === after) return <p className="lb-muted">{t('noDifference')}</p>
  const labels = variant === 'properties' ? ['diskProperties', 'nodeProperties'] as const
    : variant === 'disk' ? ['diskText', 'myDraft'] as const : ['oldText', 'newText'] as const
  return <section className="lb-diff" aria-label={t('compareNote')}>
    <div className="lb-diff-key"><span>− {t(labels[0])}</span><span>+ {t(labels[1])}</span></div>
    {diff.map((part, index) => {
      // Fold only unchanged context. Every changed line stays visible, and
      // the original text remains available for inspection without editing.
      if ('count' in part && !part.added && !part.removed && (part.count > 5 || part.value.length > 180)) {
        return <details key={index} className="lb-diff-context">
          <summary>{t('unchangedLines', { count: part.count })}</summary>
          <pre>{part.value}</pre>
        </details>
      }
      return <div key={index} data-change={part.added ? 'plus' : part.removed ? 'minus' : 'same'}>
        <span aria-hidden>{part.added ? '+' : part.removed ? '−' : ' '}</span>
        <pre>{part.value}</pre>
      </div>
    })}
  </section>
}

export function UpdateNotice({ node, state, draft, t, completed, locked }: Pick<WidgetProps, 't'> & {
  node: LearningNode; state: DraftState; draft: ReviewDraft; completed?: number; locked: boolean
}) {
  const prior = node.confirmedNote
  if (!prior || !completed || completed <= prior.lastSyncedTurn || locked) return null
  const checked = state.reviewedThrough === completed
  const unchanged = state.markdown === state.confirmedMarkdown
  return <div className="lb-delta">
    <div><strong>{t('turnDelta', { count: completed - prior.lastSyncedTurn })}</strong>
      {!checked && <button className="lb-btn" title={t('unseenHint')} disabled={!!state.busy || !!state.proposal || !!state.generating}
        onClick={() => void draft.extract('incremental')}>{t('delta')}</button>}
    </div>
    {unchanged && !state.proposal && !state.generating
      ? <button className="lb-btn lb-skip-update" disabled={!!state.busy || !!state.conflict}
        onClick={() => void draft.markReviewed(completed, prior.revision)}>{t('markRead')}</button>
      : !state.proposal && !state.generating && <label><input type="checkbox" checked={checked} disabled={!!state.busy}
        onChange={e => draft.set({ reviewedThrough: e.target.checked ? completed : undefined })}/>
        {t('reviewedDelta')}</label>}
  </div>
}

export function Suggestion({ t, draft, proposal, markdown, busy }: Pick<WidgetProps, 't'> & {
  draft: ReviewDraft; proposal: Proposal; markdown: string; busy?: boolean
}) {
  const [armed, arm] = useState<string>()
  const [compare, toggle] = useState(false)
  const pane = useRef<HTMLElement>(null)
  const { parts, skipped } = proposal
  const incremental = proposal.mode === 'incremental'
  const replace = armed === markdown
  const { duplicate, complete, merged, hasNew, hasSelection } = useMemo(
    () => planMerge(markdown, proposal, replace), [markdown, proposal, replace])
  const accept = !complete ? 'applyParts' : incremental ? 'applyAll' : markdown ? 'appendNote' : 'acceptNote'
  useEffect(() => { pane.current?.scrollIntoView?.({ block: 'nearest' }) }, [])
  return <section ref={pane} className="lb-suggestion" aria-label={t('proposal')}>
    <div className="lb-suggestion-head">
      <strong>{t('proposal')} · {t('suggestionOnly')}</strong>
      <button className="lb-btn" onClick={() => { toggle(!compare); arm(undefined) }}>{t(compare ? 'compareBack' : 'compareOriginal')}</button>
    </div>
    {compare ? <NoteDiff t={t} before={markdown} after={merged}/> :
      <div className="lb-proposal-parts">
        {duplicate.includes(true) && <div className="lb-included">{t(hasNew ? 'skipDuplicates' : 'alreadyIncluded')}</div>}
        {hasNew && parts.length > 1 && <small>{t('selectChanges')}</small>}
        {parts.map((part, i) => <div key={i} className="lb-proposal-part" data-skip={duplicate[i] || skipped.has(i)}>
          {parts.length > 1 && <input type="checkbox" aria-label={t('selectChanges') + ' ' + (i + 1)}
            disabled={duplicate[i]} checked={!duplicate[i] && !skipped.has(i)} onChange={() => {
              const next = new Set(skipped)
              if (!next.delete(i)) next.add(i)
              arm(undefined)
              draft.set({ proposal: { ...proposal, skipped: next } })
            }}/>}
          <article className="lb-preview"><MarkdownBody value={part}/></article>
        </div>)}
      </div>}
    <div className="lb-review-bar">
      <button className="lb-btn" onClick={() => draft.set({ proposal: undefined })}>{t('declineNote')}</button>
      {!!markdown && !incremental && !skipped.size && hasNew && <button className="lb-btn" disabled={busy} onClick={() => {
        if (replace) draft.applyProposal(true)
        else { arm(markdown); toggle(true) }
      }}>{t(replace ? 'replaceSure' : 'replaceNote')}</button>}
      {!replace && hasNew && <button className="lb-btn lb-primary" disabled={busy || !hasSelection}
        onClick={() => draft.applyProposal()}>{t(accept)}</button>}
    </div>
  </section>
}

export function ConflictPanel({ state, draft, t }: Pick<WidgetProps, 't'> & { state: DraftState; draft: ReviewDraft }) {
  const { conflict, busy, markdown } = state
  const [compare, show] = useState(false)
  const banner = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (conflict) {
      show(conflict !== true && !!conflict.changedAgain)
      banner.current?.scrollIntoView?.({ block: 'start' })
    }
  }, [conflict])
  if (!conflict) return null
  const properties = conflict !== true && conflict.properties
  const bodyChanged = conflict === true || conflict.diskMarkdown !== markdown
  return <div role="alert" className="lb-conflict" ref={banner}>
      <strong>{t(conflict !== true && conflict.changedAgain ? 'diskChangedAgain' : 'conflict')} {conflict !== true && conflict.relativePath}</strong>
      {properties && <span className="lb-property-warning">{t('propertyWarning')}</span>}
      {conflict !== true && <button className="lb-btn" aria-expanded={compare} onClick={() => show(!compare)}>{t(compare ? 'closeCompare' : 'diskCompare')}</button>}
      {compare && conflict !== true && <div className="lb-disk-diff">
        {properties && <NoteDiff before={properties.disk} after={properties.node} t={t} variant="properties"/>}
        <NoteDiff before={conflict.diskMarkdown} after={markdown} t={t} variant="disk"/>
      </div>}
      {bodyChanged && <button className="lb-btn" disabled={!!busy} onClick={() => void draft.loadDisk()}>{t('loadDisk')}</button>}
      {state.previous !== undefined && <button className="lb-btn" disabled={!!busy}
        onClick={() => { draft.edit(state.previous!); draft.set({ previous: undefined }) }}>{t('undoDisk')}</button>}
      <button className="lb-btn" disabled={!!busy || !markdown.trim() || !!state.generating || !!state.proposal} onClick={() => void draft.confirm('overwrite')}>{t('overwrite')}</button>
      <button className="lb-btn" disabled={!!busy || !markdown.trim() || !!state.generating || !!state.proposal} onClick={() => void draft.confirm('save-as')}>{t('saveAs')}</button>
    </div>
}
