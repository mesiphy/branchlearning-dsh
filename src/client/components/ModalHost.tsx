import type { WidgetProps } from '../locales.js'
import type { SessionAccess } from '../session.js'
import { useView } from '../store.js'
import { CreateBranchModal } from './CreateBranchModal.js'
import { VaultSetupDialog } from './VaultSetupDialog.js'
import { CreateTreeModal } from './CreateTreeModal.js'
import { SelectionAnnotatePopover } from './SelectionAnnotatePopover.js'
import { OrganizeModal } from './OrganizeModal.js'
import { field, ModalForm } from './ModalForm.js'
import { ClipDialog, ClipNotice } from './NoteClip.js'

export function ModalHost(props: WidgetProps & { access: SessionAccess }) {
  const { store, t } = props
  const { modal, tree, clipResult } = useView(store)
  if (!modal) return clipResult ? <ClipNotice t={t} store={store} result={clipResult}/> : null
  switch (modal.kind) {
    case 'clip': return <ClipDialog {...props} source={modal.source}/>
    case 'vault': return <VaultSetupDialog {...props} />
    case 'tree': return <CreateTreeModal {...props} />
    case 'branch': return <CreateBranchModal {...props} {...modal} />
    case 'annotate': return <SelectionAnnotatePopover {...props} {...modal} />
    case 'organize': return <OrganizeModal {...props} treeId={modal.treeId} />
  }
  const { nodeId, treeId } = modal
  const node = tree?.nodes[nodeId]
  if (!node || tree.id !== treeId) return null
  if (modal.kind === 'delete') return <ModalForm {...props} heading={t('deleteBranch')}
    action={t('confirmDelete')} submit={() => store.deleteBranch({ treeId, nodeId })}>
    <strong>{node.shortTitle}</strong>
    <p>{t('deleteWarning')}</p>
  </ModalForm>
  return <ModalForm {...props} heading={t('exportBranch')} action={t('exportBranch')} submit={fields =>
    store.exportBranch({ treeId, nodeId, fileName: field(fields, 'fileName') || undefined })}>
    <label>{t('filename')}<input name="fileName" placeholder={node.shortTitle + '-branch.md'} /></label>
    <small>{t('exportHint')}</small>
  </ModalForm>
}
