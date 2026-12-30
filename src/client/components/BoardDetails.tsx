import {
  ArrowRight, ChevronRight, Circle, CircleCheck, CircleDashed, CircleHelp, Eye, FileText,
  GitBranchPlus, Link2, Maximize2, PencilLine, Plus, Route, Unlink, X,
} from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { LearningMapDraft, LearningNode, LearningStatus, LearningTree } from '../../shared/types.js'
import type { relations } from '../graph/board.js'
import type { WidgetProps } from '../locales.js'
import { messageOf } from '../store.js'
import { CompactNote } from './CompactNote.js'

export const statusOrder: LearningStatus[] = ['understood', 'exploring', 'uncertain', 'todo']
export type Inspector = 'cardTalk' | 'cardNote' | 'cardLinks' | 'reviewRoute'

export function Status({ t, value }: Pick<WidgetProps, 't'> & { value: LearningStatus }) {
  const Icon = { todo: Circle, uncertain: CircleHelp, exploring: CircleDashed, understood: CircleCheck }[value]
  const label = t(value === 'uncertain' ? 'compactUncertain' : value)
  return <span className="lb-study-state" data-state={value} title={label}><Icon size={13} aria-hidden/><span>{label}</span></span>
}

type NodeProps = WidgetProps & { node: LearningNode }
type Reading = { text?: string; label: 'confirmed' | 'draft' | 'latestAnswer'; changed?: boolean } | { error: string }

// Only the open note or the revealed review answer is read. Never save a draft
// or invoke the model just because somebody browsed a card.
function ReadingPane({ t, store, node }: NodeProps) {
  const [reading, setReading] = useState<Reading>()
  const { treeId, id: nodeId, updatedAt } = node
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const ids = { treeId, nodeId }
    async function read(): Promise<Reading> {
      const note = await store.call('note/getDraft', ids, signal)
      if (note.markdown?.trim()) {
        return { label: note.source === 'confirmed' ? 'confirmed' : 'draft', text: note.markdown ?? undefined, changed: note.externalModified }
      }
      const answer = await store.call('note/readAnswer', ids, signal)
      return { label: 'latestAnswer', text: answer.markdown ?? undefined }
    }
    void read().then(result => {
      if (!signal.aborted) setReading(result)
    }, error => {
      if (!signal.aborted) setReading({ error: messageOf(error) })
    })
    return () => controller.abort()
  }, [store, treeId, nodeId, updatedAt])
  if (!reading) return <p role="status">{t('loading')}</p>
  if ('error' in reading) return <p role="alert">{reading.error}</p>
  return <>
    {reading.text?.trim() ? <>
      <div className="lb-note-flag"><FileText size={15} aria-hidden/>{t(reading.label)}</div>
      {reading.changed && <p role="alert">{t('conflict')}</p>}
      <article className="lb-preview">
        <Markdown remarkPlugins={[remarkGfm]} skipHtml disallowedElements={['img']}>{reading.text}</Markdown>
      </article>
    </> : <p className="lb-muted">{t('noAnswer')}</p>}
    <button className="lb-btn lb-outline-action" onClick={() => store.set({ fullMap: false, mode: 'review' })}>
      <FileText size={15} aria-hidden />{t('review')}
    </button>
  </>
}

type Links = ReturnType<typeof relations>
type DetailsProps = NodeProps & {
  tree: LearningTree; number: string; tab: Inspector; links: Links; plan?: LearningMapDraft
  selectedLink?: string; onLinkSaved: (id: string) => void
  chat: ReactNode; route: string[]; onSelect: (id: string) => void
  onTab: (tab: Inspector) => void; onClose: () => void
}

function LinkEditor({ t, initial, busy, onSave, onCancel }: Pick<WidgetProps, 't'> & {
  initial?: string; busy: boolean; onSave: (text: string) => void; onCancel: () => void
}) {
  const [note, setNote] = useState(initial ?? '')
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    input.current?.focus({ preventScroll: true })
    input.current?.closest('form')?.scrollIntoView?.({ block: 'nearest' })
  }, [])
  return <form className="lb-link-editor" onSubmit={e => {
    e.preventDefault()
    if (!busy) onSave(note.trim())
  }}>
    <label>{t('linkNote')}
      <textarea className="lb-control" ref={input} rows={2} placeholder={t('whyLinked')} value={note} disabled={busy}
        onChange={e => setNote(e.target.value)} onKeyDown={e => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel() }
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            e.currentTarget.form?.requestSubmit()
          }
        }}/>
    </label>
    <div>
      <button type="button" className="lb-btn" disabled={busy} onClick={onCancel}>{t('cancel')}</button>
      <button type="submit" className="lb-btn lb-primary" disabled={busy}>{t(busy ? 'saving' : initial === undefined ? 'link' : 'saveLinkNote')}</button>
    </div>
  </form>
}

function LinkPanel({ tree, node, store, t, onSelect, plan, links, selectedLink, onLinkSaved }: DetailsProps) {
  const [choice, setChoice] = useState('')
  const [editing, edit] = useState('')
  const [removing, remove] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const highlighted = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (selectedLink) highlighted.current?.scrollIntoView?.({ block: 'nearest' })
  }, [selectedLink])
  const children = Object.values(tree.nodes).filter(n => n.parentId === node.id)
  const editable = tree.status !== 'archived'
  const pending = plan?.openQuestions.filter(q => q.relatedNodeIds.includes(node.id)) ?? []
  const change = async (otherId: string, linked: boolean, note?: string) => {
    setError('')
    setBusy(true)
    try {
      await store.setLink({ treeId: tree.id, nodeId: node.id, otherId, linked, note })
      if (linked && note && store.snapshot().nodeId === node.id) onLinkSaved(otherId)
      if (otherId === choice) setChoice('')
      edit('')
      remove('')
    } catch (e) { setError(messageOf(e)) }
    finally { setBusy(false) }
  }
  const row = (id: string, action?: 'link' | 'unlink') => {
    const other = tree.nodes[id]!
    const note = links.notes.get(id)
    const editLabel = t(note ? 'editLinkNote' : 'addLinkNote')
    return <div key={id} className="lb-linked-item" ref={selectedLink === id ? highlighted : undefined}
      data-selected={selectedLink === id}>
      <div className="lb-link-row">
        <button className="lb-btn lb-linked" data-state={other.learningStatus} onClick={() => onSelect(id)}>
          <span className="lb-mark-dot"/><span>{other.shortTitle}</span><ChevronRight size={15} aria-hidden/>
        </button>
        {action === 'unlink' && editable && <button className="lb-btn" disabled={busy || !!choice || !!editing}
          title={editLabel} aria-label={editLabel + ' · ' + other.shortTitle}
          onClick={() => { edit(id); remove('') }}><PencilLine size={15}/></button>}
        {action && editable && <button className="lb-btn" disabled={busy || !!choice || !!editing} aria-label={t(action) + ' · ' + other.shortTitle}
          title={t(action)} onClick={() => {
            if (action === 'link') setChoice(id)
            else if (note) { remove(id); edit('') }
            else void change(id, false)
          }}>
          {action === 'link' ? <Link2 size={15}/> : <Unlink size={15}/>}
        </button>}
      </div>
      {editing === id && editable
        ? <LinkEditor t={t} initial={note ?? ''} busy={busy} onSave={value => void change(id, true, value)} onCancel={() => edit('')}/>
        : note && <p className="lb-link-text">{note}</p>}
      {removing === id && editable && <div className="lb-remove-link">
        <button className="lb-btn" disabled={busy} onClick={() => remove('')}>{t('cancel')}</button>
        <button className="lb-btn lb-danger" disabled={busy} onClick={() => void change(id, false)}>{t('confirmUnlink')}</button>
      </div>}
    </div>
  }
  return <div className="lb-detail-body">
    {node.parentId && <><h4>{t('fromParent')}</h4>{row(node.parentId)}</>}
    {children.length > 0 && <><h4>{t('children')} · {children.length}</h4>{children.map(n => row(n.id))}</>}
    <h4 className="lb-related-head">{t('related')}</h4>
    {[...links.manual].map(id => row(id, 'unlink'))}
    {links.suggested.size > 0 && <><h4>{t('suggested')}</h4>{[...links.suggested].map(id => row(id, 'link'))}</>}
    {!!links.options.length && editable ? <div className="lb-add-link">
      <select className="lb-control" aria-label={t('chooseRelated')} value={choice} disabled={busy || !!editing} onChange={e => setChoice(e.target.value)}>
        <option value="">{t('chooseRelated')}</option>
        {links.options.map(n => <option value={n.id} key={n.id}>{n.shortTitle}</option>)}
      </select>
      {choice && links.options.some(n => n.id === choice) && <LinkEditor key={choice} t={t} busy={busy}
        onCancel={() => setChoice('')} onSave={value => void change(choice, true, value || undefined)}/>}
    </div> : !links.all.size && <p className="lb-muted">{t('noLinks')}</p>}
    {error && <p role="alert">{error}</p>}
    {!!pending.length && editable && <>
      <h4>{t('questions')}</h4>
      {pending.map((q, i) => <button className="lb-btn lb-linked" key={i}
        onClick={() => store.branch(node.id, { initialPrompt: q.question, shortTitle: q.suggestedTitle, questionType: q.questionType })}>
        <span>{q.question}</span><GitBranchPlus aria-hidden size={16}/>
      </button>)}
    </>}
  </div>
}

function Review({ route, onSelect, onClose, store, t, node, number, plan }: DetailsProps) {
  const [shown, reveal] = useState(false)
  const index = Math.max(0, route.indexOf(node.id))
  const hint = plan?.reviewOrder.find(step => step.nodeId === node.id)?.reason
  const next = route[index + 1]
  return <>
    <header className="lb-detail-head">
      <div className="lb-detail-row">
        <strong><Route size={16} aria-hidden/>{t('reviewRoute')} · {index + 1} / {route.length}</strong>
        <button className="lb-btn" aria-label={t('closeDrawer')} onClick={onClose}><X size={16}/></button>
      </div>
      <div className="lb-stepper">{route.map((id, i) => <span key={id} data-done={i <= index}/>)}</div>
    </header>
    <div className="lb-detail-body" aria-live="polite">
      <span className="lb-muted">{number} · {node.shortTitle}</span>
      <h3>{node.initialPrompt}</h3>
      {!shown ? <button className="lb-btn lb-outline-action" onClick={() => reveal(true)}><Eye size={16} aria-hidden/>{t('showConclusion')}</button>
        : <>
          {hint && <><h4>{t('reviewHint')}</h4><p>{hint}</p></>}
          <ReadingPane store={store} t={t} node={node}/>
        </>}
    </div>
    <footer className="lb-detail-end">
      <button className="lb-btn lb-outline-action" disabled={!index} onClick={() => onSelect(route[index - 1]!)}>{t('previousStep')}</button>
      <button className="lb-btn lb-primary" onClick={() => next ? onSelect(next) : onClose()}>{t(next ? 'nextStep' : 'finishReview')}<ArrowRight size={15}/></button>
    </footer>
  </>
}

export function BoardDetails(props: DetailsProps) {
  const { t, store, tree, node, number, tab, onTab, onClose, chat } = props
  const learned = node.learningStatus === 'understood'
  const editable = tree.status !== 'archived'
  return <aside className="lb-inspector" aria-label={t('nodeDetails')}>
    {tab === 'reviewRoute' ? <Review {...props} key={node.id}/> : <>
      <header className="lb-detail-head">
        <div className="lb-detail-row">
          <span><span className="lb-number">{number}</span> · {t(node.questionType)}</span>
          <div>
            {tab !== 'cardNote' && <button className="lb-btn" aria-label={t('openNode')}
              title={t('openNode')} onClick={() => store.jump(node.id)}><Maximize2 size={15}/></button>}
            <button className="lb-btn" aria-label={t('closeDrawer')} onClick={onClose}><X size={16}/></button>
          </div>
        </div>
        <h3 title={node.shortTitle}>{node.shortTitle}</h3>
        <div className="lb-versions">
          <Status t={t} value={node.learningStatus}/>
          {node.reviewStatus !== 'exploring' && <span data-outdated={node.reviewStatus === 'outdated'}>· {t(node.reviewStatus)}</span>}
          {node.confirmedNote && <span>v{node.confirmedNote.revision}</span>}
        </div>
      </header>
      <div className="lb-detail-tabs" role="group" aria-label={t('nodeDetails')}>
        {(['cardTalk','cardNote','cardLinks'] as const).map(label =>
          <button key={label} className="lb-btn" aria-pressed={tab === label} onClick={() => onTab(label)}>{t(label)}</button>)}
      </div>
      {tab === 'cardTalk' && chat}
      {tab === 'cardNote' && <CompactNote key={node.id} store={store} t={t} tree={tree} node={node}/>}
      {tab === 'cardLinks' && <LinkPanel {...props} key={node.id}/>}
      {tab !== 'cardNote' && <footer className="lb-detail-end">
        <button className="lb-btn lb-outline-action" disabled={!editable} onClick={() => void store.edit({
          treeId: tree.id, nodeId: node.id, learningStatus: learned ? 'uncertain' : 'understood',
        })}>
          {learned ? <CircleHelp size={16} aria-hidden/> : <CircleCheck size={16} aria-hidden/>}
          {t(learned ? 'uncertain' : 'markUnderstood')}
        </button>
        <button className="lb-btn lb-primary" disabled={!editable} onClick={() => store.branch(node.id)}><Plus size={16} aria-hidden/>{t('followUp')}</button>
      </footer>}
    </>}
  </aside>
}
