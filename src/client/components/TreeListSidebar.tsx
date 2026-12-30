import { titleState } from './titleState.js'
import { useState } from 'react'
import type { WidgetProps } from '../locales.js'
import { useView } from '../store.js'
import { ConnectionDetails, type ClientConfig } from '../panel.js'

export function TreeListSidebar({ store, t, config }: WidgetProps & { config: ClientConfig }) {
  const [query, search] = useState('')
  const view = useView(store)
  const trees = view.trees.filter(tree => (tree.status === 'archived') === view.archived
    && [tree.title, tree.description].some(value => value?.toLowerCase().includes(query.trim().toLowerCase())))
  return <aside className="lb-side" aria-label={t('trees')}>
    <div className="lb-row">
      <strong>{t('trees')}</strong>
      <button className="lb-btn" onClick={() => void store.refresh()} title={t('sync')} aria-label={t('sync')}>↻</button>
    </div>
    <button className="lb-btn lb-primary" onClick={() => store.set({ modal: { kind: 'tree' } })}>＋ {t('newTree')}</button>
    <input className="lb-control" type="search" placeholder={t('search')} aria-label={t('search')}
      value={query} onChange={e => search(e.target.value)} />
    <div className="lb-switch" role="group" aria-label={t('filterTrees')}>
      {(['active', 'archived'] as const).map(key => <button className="lb-btn" key={key}
        aria-pressed={(key === 'archived') === view.archived} onClick={() => {
          store.set({ archived: key === 'archived' })
          store.selectTree()
        }}>{t(key)}</button>)}
    </div>
    <div className="lb-list">
      {trees.map(tree => <div className="lb-card" key={tree.id} data-selected={tree.id === view.treeId}>
        <button className="lb-btn lb-entry" aria-current={tree.id === view.treeId ? 'true' : undefined} onClick={() => store.selectTree(tree.id)}>
          <strong {...titleState(tree.titleSource)}>{tree.title}</strong>
          <small>{tree.nodeCount} {t('nodes')} · {tree.confirmedCount} {t('notes')}</small>
        </button>
        <button className="lb-btn" onClick={() => void store.archive(tree.id, !view.archived)}>
          {t(view.archived ? 'restore' : 'archive')}
        </button>
      </div>)}
      {!trees.length && !view.loading && <p className="lb-muted">{t('noMatches')}</p>}
    </div>
    <small role="status" className="lb-muted" data-connection={view.connection}>{t(view.connection)}</small>
    <button className="lb-btn lb-setup" onClick={() => store.set({ modal: { kind: 'vault' } })}>{t('vault')}</button>
    <ConnectionDetails t={t} mode={view.theme.mode} call={store.call} config={config} />
  </aside>
}
