import { useEffect, useState } from 'react'
import { Check, X } from 'lucide-react'
import type { LearningTree, LearningTreeSummary } from '../../shared/types.js'
import { preorder } from '../../shared/tree.js'
import type { WidgetProps } from '../locales.js'
import { messageOf, type ClipResult, type NoteClip } from '../store.js'
import { useThemeAttributes } from '../theme.js'
import { Dialog } from './ModalForm.js'

export function ClipNotice({ result, store, t }: WidgetProps & { result: ClipResult }) {
  const theme = useThemeAttributes(store)
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  useEffect(() => {
    if (hover || focus) return
    const timer = setTimeout(() => {
      if (store.snapshot().clipResult === result) store.set({ clipResult: undefined })
    }, result.error ? 6000 : 5000)
    return () => clearTimeout(timer)
  }, [store, result, hover, focus])
  return <div {...theme} className="lb-clip-notice" role={result.error ? 'alert' : 'status'}
    onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
    onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}>
    {!result.error && <Check size={16} aria-hidden/>}
    <span title={result.text}>{!result.error && t(result.duplicate ? 'alreadyIncluded' : 'clipSaved') + ' · '}{result.text}</span>
    {result.target && <button className="lb-btn lb-clip-open" onClick={() => void store.openClippedNote(t('noNodes'))}>
      {t('noteReading')}
    </button>}
    <button className="lb-btn" aria-label={t('close')} onClick={() => store.set({ clipResult: undefined })}><X size={14}/></button>
  </div>
}

// Ordinary DSH chats have no implicit destination. The user chooses the
// receiving tree and node without changing the active conversation.
export function ClipDialog({ store, t, source }: WidgetProps & { source: NoteClip }) {
  const [trees, setTrees] = useState<LearningTreeSummary[]>()
  const [treeId, chooseTree] = useState('')
  const [tree, setTree] = useState<LearningTree>()
  const [nodeId, chooseNode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void store.call('tree/list', {}, signal).then(({ trees }) => {
      if (signal.aborted) return
      setTrees(trees)
      chooseTree(trees.find(v => v.id === store.snapshot().treeId)?.id ?? trees[0]?.id ?? '')
    }, e => { if (!signal.aborted) setError(messageOf(e)) })
    return () => controller.abort()
  }, [store])
  useEffect(() => {
    if (!treeId) return
    const controller = new AbortController()
    const { signal } = controller
    void store.call('tree/get', { treeId }, signal).then(({ tree }) => {
      if (signal.aborted) return
      setTree(tree)
      const id = store.snapshot().nodeId
      chooseNode(id && tree.nodes[id] ? id : tree.rootNodeId)
    }, e => { if (!signal.aborted) setError(messageOf(e)) })
    return () => controller.abort()
  }, [store, treeId])
  const target = tree?.id === treeId && tree.nodes[nodeId]
  async function submit() {
    if (!target || busy) return
    setBusy(true)
    try { await store.clipInto(source, target); store.set({ modal: undefined }) }
    catch (e) { setError(messageOf(e)) }
    finally { setBusy(false) }
  }
  return <Dialog t={t} store={store} heading={t('addToNote')} pending={busy}>
    {trees?.length ? <fieldset disabled={busy}>
      <label>{t('targetTree')}<select value={treeId} onChange={e => { chooseTree(e.target.value); setError('') }}>
        {trees.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
      </select></label>
      <label>{t('clipTarget')}<select value={nodeId} disabled={!target} onChange={e => chooseNode(e.target.value)}>
        {tree?.id === treeId && preorder(tree).map(({ node, depth }) =>
          <option key={node.id} value={node.id}>{'　'.repeat(depth)}{node.shortTitle}</option>)}
      </select></label>
      <small>{t('clipHint')}</small>
    </fieldset> : <p>{trees ? t('clipNoTree') : !error && t('loading')}</p>}
    {error && <p role="alert">{error}</p>}
    <footer>
      <button className="lb-btn" disabled={busy} onClick={() => store.set({ modal: undefined })}>{t('cancel')}</button>
      <button className="lb-btn lb-primary" disabled={!target || busy} onClick={() => void submit()}>{t('addToNote')}</button>
    </footer>
  </Dialog>
}
