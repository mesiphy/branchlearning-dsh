import { useState } from 'react'
import type { ResponseFor } from '../../shared/rpc-contract.js'
import type { WidgetProps } from '../locales.js'
import { messageOf, useView } from '../store.js'
import { Dialog } from './ModalForm.js'

export function OrganizeModal({ store, t, treeId }: WidgetProps & { treeId: string }) {
  const { tree, nodeId } = useView(store)
  const [include, setInclude] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<ResponseFor<'export/organize'>>()
  if (!tree || tree.id !== treeId) return null
  const chip = (id: string, index: number) => <button key={index} className="lb-btn lb-source-chip"
    disabled={!tree.nodes[id]} onClick={() => store.jump(id)}>{tree.nodes[id]?.shortTitle ?? id}</button>

  return <Dialog store={store} t={t} heading={t('organize')} pending={pending}>
    <div className="lb-organize">
      <label><input type="checkbox" checked={include} disabled={pending} onChange={e => setInclude(e.target.checked)} />
        {t('includeUnconfirmed')}</label>
      <button className="lb-btn lb-primary" disabled={pending} onClick={async () => {
        setPending(true)
        setError('')
        setResult(undefined)
        try { setResult(await store.organize(treeId, include)) }
        catch (reason) { if (!store.promptForVault(reason)) setError(messageOf(reason)) }
        finally { setPending(false) }
      }}>{t(pending ? 'loading' : 'startOrganize')}</button>
      {error && <p role="alert" className="lb-error">{error}</p>}
      {result && <article>
        <code>{result.relativePath}</code>
        <h3>{t('overview')}</h3><p>{result.draft.summary}</p>
        <h3>{t('order')}</h3><ol>{result.draft.reviewOrder.map((step, i) =>
          <li key={i}>{chip(step.nodeId, i)} {step.reason}</li>)}</ol>
        <h3>{t('insights')}</h3>
        {result.draft.keyInsights.map((item, i) => <div className="lb-insight" key={i}>
          <strong>{item.title}</strong><p>{item.detail}</p>{item.sourceNodeIds.map(chip)}
        </div>)}
        <h3>{t('questions')}</h3>
        {result.draft.openQuestions.map((item, i) => <div className="lb-question" key={i}>
          <p>{item.question}</p>
          <button className="lb-btn" disabled={tree.status === 'archived'} onClick={() => store.set({
            modal: {
              kind: 'branch', treeId,
              parentNodeId: item.relatedNodeIds.find(id => tree.nodes[id]) ?? nodeId ?? tree.rootNodeId,
              defaults: { shortTitle: item.suggestedTitle, initialPrompt: item.question, questionType: item.questionType },
            },
          })}>{t('convert')}</button>
        </div>)}
      </article>}
      <footer><button className="lb-btn" disabled={pending} onClick={() => store.set({ modal: undefined })}>{t('close')}</button></footer>
    </div>
  </Dialog>
}
