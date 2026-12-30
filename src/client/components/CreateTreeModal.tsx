import type { WidgetProps } from '../locales.js'
import type { SessionAccess } from '../session.js'
import { field, ModalForm } from './ModalForm.js'

export function CreateTreeModal({ t, store, access }: WidgetProps & { access: SessionAccess }) {
  return <ModalForm promptFirst t={t} store={store} heading={t('newTree')} submit={async fields => {
    const title = field(fields, 'title')
    const initialPrompt = field(fields, 'initialPrompt')
    if (!initialPrompt) throw new Error(t('required'))
    await store.createTree({
      ...(title && { title }), initialPrompt,
      description: field(fields, 'description') || undefined,
      cwd: field(fields, 'cwd') || undefined,
    })
  }}>
    <details className="lb-more">
      <summary>{t('more')}</summary>
      <label>{t('treeTitle')}{t('autoName')}<input name="title" /></label>
      <label>{t('description')}<input name="description" /></label>
      <label>{t('cwd')}<input name="cwd" defaultValue={access.currentCwd()} placeholder={t('cwdHint')} /></label>
    </details>
  </ModalForm>
}
