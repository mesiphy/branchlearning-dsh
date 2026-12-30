import { branchTypes } from '../../shared/rpc-contract.js'
import { GitBranch } from 'lucide-react'
import { useState } from 'react'
import type { BranchDefaults } from '../store.js'
import type { WidgetProps } from '../locales.js'
import { field, ModalForm } from './ModalForm.js'

export function QuestionTypeField({ t, defaults }: Pick<WidgetProps, 't'> & { defaults?: BranchDefaults }) {
  return <label>{t('question')}<select name="questionType" defaultValue={defaults?.questionType ?? ''}>
    <option value="">{t('autoType')}</option>
    {branchTypes.options.map(type => <option key={type} value={type}>{t(type)}</option>)}
  </select></label>
}

export function CutField({ t }: Pick<WidgetProps, 't'>) {
  return <label>{t('cut')}<select name="cutKind">
    <option value="latest-completed-turn">{t('completed')}</option>
    <option value="latest-started">{t('started')}</option>
  </select></label>
}

export function CreateBranchModal({ t, store, treeId, parentNodeId, defaults, fromMap }: WidgetProps & {
  treeId: string; parentNodeId: string; defaults?: BranchDefaults; fromMap?: boolean
}) {
  const [kind, setKind] = useState(defaults?.questionType)
  const parent = store.snapshot().tree?.nodes[parentNodeId]
  return <ModalForm promptFirst t={t} store={store} heading={t(fromMap ? 'boardBranch' : 'newBranch')}
    promptLabel={fromMap ? t('branchQuestion') : undefined}
    introduction={fromMap && parent && <div className="lb-origin"><GitBranch size={16} aria-hidden />{t('branchOrigin')} · <strong>{parent.shortTitle}</strong></div>}
    initialPrompt={defaults?.initialPrompt} submit={async fields => {
    const shortTitle = field(fields, 'shortTitle')
    const questionType = field(fields, 'questionType')
    const initialPrompt = field(fields, 'initialPrompt')
    if (!initialPrompt) throw new Error(t('required'))
    await store.createBranch({
      treeId, parentNodeId, initialPrompt, excerpt: field(fields, 'excerpt') || undefined,
      ...(shortTitle && { shortTitle }),
      ...(questionType && { questionType: branchTypes.parse(questionType) }),
      cutKind: field(fields, 'cutKind') === 'latest-started' ? 'latest-started' : 'latest-completed-turn',
    }, fromMap)
  }}>
    {fromMap && <div className="lb-question-types" role="group" aria-label={t('question')}>
      <input type="hidden" name="questionType" value={kind ?? ''} />
      <button type="button" className="lb-btn" aria-pressed={!kind} onClick={() => setKind(undefined)}>{t('autoType')}</button>
      {branchTypes.options.map(option => <button className="lb-btn" type="button" key={option} aria-pressed={kind === option}
        onClick={() => setKind(option)}>{t(option)}</button>)}
    </div>}
    <details className="lb-more" open={!!defaults?.shortTitle}>
      <summary>{t('more')}</summary>
      <label>{t('shortTitle')}{t('autoName')}<input name="shortTitle" defaultValue={defaults?.shortTitle} maxLength={60} /></label>
      {!fromMap && <QuestionTypeField t={t} defaults={defaults} />}
      <CutField t={t} />
      <label>{t('excerpt')}<textarea name="excerpt" rows={2} /></label>
    </details>
  </ModalForm>
}
