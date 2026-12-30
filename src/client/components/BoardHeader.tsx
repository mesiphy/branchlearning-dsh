import { ChevronDown, Ellipsis, ListTree, MessagesSquare, NotebookPen, Workflow } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { LearningNode, LearningTree } from '../../shared/types.js'
import type { WidgetProps } from '../locales.js'
import type { ClientConfig } from '../panel.js'
import { messageOf, useView } from '../store.js'
import { ThemeToggle } from './ThemeToggle.js'
import { TreeListSidebar } from './TreeListSidebar.js'
import { titleState } from './titleState.js'

function Menu({ caption, label, children, trees }: {
  caption: ReactNode; label: string; children: ReactNode; trees?: boolean
}) {
  const details = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const el = details.current!
    function outside(e: Event) {
      if (el.open && !el.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('dialog')) el.open = false
    }
    el.ownerDocument.addEventListener('pointerdown', outside)
    el.ownerDocument.addEventListener('focusin', outside)
    return () => {
      el.ownerDocument.removeEventListener('pointerdown', outside)
      el.ownerDocument.removeEventListener('focusin', outside)
    }
  }, [])
  return <details className={trees ? 'lb-tree-picker' : 'lb-tools-menu'} ref={details}
    onKeyDown={e => {
      if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
        e.stopPropagation()
        details.current!.open = false
        details.current!.querySelector('summary')?.focus()
      }
    }}>
    <summary aria-label={label} title={label}>{caption}</summary>
    <div className="lb-drop" data-window-drag-exclude="" onClick={e => {
      if (!trees && (e.target as HTMLElement).closest('button')) {
        details.current!.open = false
        details.current!.querySelector('summary')?.focus()
      }
    }}>{children}</div>
  </details>
}

type HeaderProps = WidgetProps & {
  config: ClientConfig
  tree: LearningTree
  node: LearningNode
  onArrange?: () => void
  onView?: () => void
}

export function BoardHeader({ t, store, config, tree, node, onArrange, onView }: HeaderProps) {
  const { fullMap, outline, mode } = useView(store)
  const [pending, setPending] = useState(false)
  const treeId = tree.id, nodeId = node.id
  const modes = [
    { icon: Workflow, label: 'board', pressed: fullMap && !outline },
    { icon: ListTree, label: 'outline', pressed: fullMap && outline },
    { icon: MessagesSquare, label: 'explore', pressed: !fullMap && mode === 'explore' },
    { icon: NotebookPen, label: 'knowledge', pressed: !fullMap && mode === 'review' },
  ] as const
  async function exportCanvas() {
    setPending(true)
    store.set({ error: undefined, notice: undefined })
    try { await store.canvas(treeId) }
    catch (reason) { if (!store.promptForVault(reason)) store.set({ error: messageOf(reason) }) }
    finally { setPending(false) }
  }

  return <header className="lb-board-head" data-window-drag="">
    <div className="lb-brand">
      <svg width="29" height="29" viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <rect width="32" height="32" rx="9" fill="var(--lb-royal)"/>
        <path d="M10 23.5v-14M10 18h5a7 7 0 0 0 7-7V9.5" stroke="white" strokeWidth="2.2" strokeLinecap="round"/>
        <circle fill="white" cx="10" cy="9" r="3"/><circle fill="white" cx="22" cy="9" r="3"/>
        <circle fill="white" cx="10" cy="23" r="3"/>
      </svg>
      <strong>LearnBranch</strong><span className="lb-slash">/</span>
      <Menu trees label={t('openTrees')} caption={<><strong {...titleState(tree.titleSource)} title={tree.title}>{tree.title}</strong><ChevronDown size={15}/></>}>
        <TreeListSidebar t={t} store={store} config={config}/>
      </Menu>
    </div>
    <nav className="lb-modes" aria-label={t('workspaceMode')}>
      {modes.map(({ icon: Icon, label, pressed }) => <button className="lb-btn" key={label} aria-pressed={!!pressed}
        onClick={() => {
          onView?.()
          if (label === 'explore') store.jump(nodeId)
          else if (label === 'knowledge') store.set({ mode: 'review', fullMap: false, notice: undefined })
          else store.set({ fullMap: true, outline: label === 'outline', notice: undefined })
        }}><Icon aria-hidden />{t(label)}</button>)}
    </nav>
    <Menu label={t('boardTools')} caption={<Ellipsis size={20}/>}>
      <div className="lb-actions">
        <button className="lb-btn lb-primary" onClick={() => store.set({ modal: { kind: 'organize', treeId } })}>{t('organize')}</button>
        <button className="lb-btn" disabled={pending} onClick={exportCanvas}>{t('canvas')}</button>
        <button className="lb-btn" onClick={() => store.set({ modal: { kind: 'export', treeId, nodeId } })}>{t('exportBranch')}</button>
        {onArrange && <button className="lb-btn" onClick={onArrange}>{t('resetLayout')}</button>}
        <ThemeToggle t={t} store={store} />
        <button className="lb-btn lb-danger" disabled={!node.parentId}
          onClick={() => store.set({ modal: { kind: 'delete', treeId, nodeId } })}>{t('deleteBranch')}</button>
      </div>
    </Menu>
  </header>
}
