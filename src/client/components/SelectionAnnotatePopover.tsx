import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { branchTypes, type ChatSource } from '../../shared/rpc-contract.js'
import { preorder } from '../../shared/tree.js'
import type { LearningTree } from '../../shared/types.js'
import type { WidgetProps } from '../locales.js'
import { messageOf, type AnchorRect } from '../store.js'
import { useThemeAttributes } from '../theme.js'
import { CutField, QuestionTypeField } from './CreateBranchModal.js'
import { cycleFocus, field } from './ModalForm.js'

function position(card: HTMLElement, anchor?: AnchorRect) {
  const { innerWidth, innerHeight } = card.ownerDocument.defaultView!
  const { width, height } = card.getBoundingClientRect()
  const clamp = (n: number, max: number) => Math.max(12, Math.min(n, max - 12))
  const rect = innerWidth >= 600 ? anchor : undefined
  const left = rect ? rect.left : (innerWidth - width) / 2
  const top = rect ? (rect.bottom + 8 + height <= innerHeight - 12
    ? rect.bottom + 8 : rect.top - 8 - height) : (innerHeight - height) / 2
  card.style.left = clamp(left, innerWidth - width) + 'px'
  card.style.top = clamp(top, innerHeight - height) + 'px'
}

function match(trees: LearningTree[], sessionId: string) {
  for (const tree of trees) {
    const parent = Object.values(tree.nodes).find(node => node.sessionId === sessionId)
    if (parent) return { treeId: tree.id, parentNodeId: parent.id }
  }
}

export function SelectionAnnotatePopover({ store, t, source, anchorRect }: WidgetProps & {
  source: ChatSource; anchorRect?: AnchorRect
}) {
  const theme = useThemeAttributes(store)
  const card = useRef<HTMLFormElement>(null)
  const busy = useRef(false)
  const composing = useRef(false)
  const [question, setQuestion] = useState('')
  const [excerpt, setExcerpt] = useState(source.excerpt ?? '')
  const [clipped, setClipped] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [more, setMore] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [trees, setTrees] = useState(() => {
    const { tree } = store.snapshot()
    return tree && tree.status !== 'archived' ? [tree] : []
  })
  // undefined means "detect automatically", null means the user chose a new tree.
  const [target, choose] = useState<{ treeId: string; parentNodeId: string } | null>()
  const parent = target === undefined ? match(trees, source.sourceSessionId) : target
  const tree = trees.find(item => item.id === parent?.treeId)
  const node = parent && tree?.nodes[parent.parentNodeId]
  const [discover, setDiscover] = useState(!node)
  const discovery = useRef<{ controller: AbortController; request: Promise<ReturnType<typeof match>> }>(undefined)

  // Share an in-flight lookup with Enter, but never cache a failed lookup as a destination.
  const discoverParent = useCallback(() => {
    if (discovery.current) return discovery.current.request
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      const { trees: list } = await store.call('tree/list', {}, signal)
      const items = await Promise.all(list.map(async row =>
        (await store.call('tree/get', { treeId: row.id }, signal)).tree))
      signal.throwIfAborted()
      setTrees(items)
      return match(items, source.sourceSessionId)
    }
    const request = load()
    discovery.current = { controller, request }
    void request.catch(reason => {
      if (signal.aborted) return
      discovery.current = undefined
      controller.abort()
      if (!busy.current) setError(messageOf(reason))
    })
    return request
  }, [store, source.sourceSessionId])

  useEffect(() => {
    if (discover) void discoverParent()
    return () => {
      discovery.current?.controller.abort()
      discovery.current = undefined
    }
  }, [discover, discoverParent])

  useLayoutEffect(() => {
    if (error && !pending) card.current?.querySelector<HTMLTextAreaElement>('.lb-ask')?.focus()
  }, [error, pending])

  useLayoutEffect(() => {
    const element = card.current!
    const doc = element.ownerDocument
    const trigger = doc.activeElement as HTMLElement | null
    const close = () => {
      if (!busy.current && !composing.current) store.set({ modal: undefined })
    }
    const outside = (event: MouseEvent) => {
      if (event.composedPath().includes(element)) return
      if (busy.current) {
        event.preventDefault()
        event.stopPropagation()
      } else if (event.type === 'pointerdown') close()
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Tab') cycleFocus(element, event)
      if (event.key === 'Escape' && !event.isComposing && !composing.current) {
        event.preventDefault()
        event.stopPropagation()
        close()
      }
    }
    element.querySelector('textarea')!.focus({ preventScroll: true })
    doc.addEventListener('pointerdown', outside, true)
    doc.addEventListener('click', outside, true)
    doc.addEventListener('keydown', key, true)
    return () => {
      doc.removeEventListener('pointerdown', outside, true)
      doc.removeEventListener('click', outside, true)
      doc.removeEventListener('keydown', key, true)
      if (trigger?.isConnected && !trigger.matches(':disabled') && !trigger.closest('[inert]')) {
        trigger.focus({ preventScroll: true })
      }
    }
  }, [store])

  useLayoutEffect(() => {
    const element = card.current!
    const win = element.ownerDocument.defaultView!
    const place = () => {
      position(element, anchorRect)
      const text = element.querySelector<HTMLElement>('.lb-citation span')
      if (text && !expanded) setClipped(text.scrollHeight > text.clientHeight)
    }
    place()
    const observer = win.ResizeObserver && new win.ResizeObserver(place)
    observer?.observe(element)
    win.addEventListener('resize', place)
    return () => {
      observer?.disconnect()
      win.removeEventListener('resize', place)
    }
  }, [anchorRect, expanded, more])

  const select = (item: LearningTree) => choose({ treeId: item.id, parentNodeId: item.rootNodeId })
  const long = clipped || excerpt.length > 54 || excerpt.split('\n').length > 2
  return <form {...theme} role="dialog" aria-label={t('importChat')} ref={card} className="lb-annotate" tabIndex={-1}
    onSubmit={async event => {
      event.preventDefault()
      const form = event.currentTarget
      const fields = new form.ownerDocument.defaultView!.FormData(form)
      const initialPrompt = field(fields, 'initialPrompt')
      if (!initialPrompt || busy.current || composing.current) return
      busy.current = true
      setPending(true)
      setError('')
      const shortTitle = field(fields, 'shortTitle')
      const title = field(fields, 'title')
      const questionType = field(fields, 'questionType')
      const prompt = { initialPrompt, ...(shortTitle && { shortTitle }) }
      try {
        // Queue a fast Enter behind discovery. An explicit target always wins.
        const destination = parent === undefined ? await discoverParent() : parent
        if (card.current !== form) return
        await store.importFromChat({
          ...source, excerpt: field(fields, 'excerpt') || undefined,
          ...(!source.messageId && {
            cutKind: field(fields, 'cutKind') === 'latest-started' ? 'latest-started' : 'latest-completed-turn',
          }),
          target: destination ? {
            kind: 'existing-tree', ...destination, ...prompt,
            ...(questionType && { questionType: branchTypes.parse(questionType) }),
          } : {
            kind: 'new-tree', ...prompt, ...(title && { title }),
            description: field(fields, 'description') || undefined, cwd: field(fields, 'cwd') || undefined,
          },
        })
      } catch (reason) {
        setError(messageOf(reason))
      } finally {
        busy.current = false
        setPending(false)
      }
    }}>
    {excerpt && <div className="lb-citation">
      <span data-expanded={expanded}>{excerpt}</span>
      {long && <button className="lb-btn" type="button" aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>{t(expanded ? 'collapseQuote' : 'expandQuote')}</button>}
    </div>}
    <textarea name="initialPrompt" className="lb-ask" aria-label={t('prompt')} rows={3} placeholder={t('askHint')}
      value={question} disabled={pending} onChange={event => setQuestion(event.target.value)}
      onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }}
      onKeyDown={event => {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing || composing.current || event.keyCode === 229) return
        if (event.shiftKey && !event.metaKey && !event.ctrlKey) return
        event.preventDefault()
        event.currentTarget.form?.requestSubmit()
      }} />
    <fieldset className="lb-options" disabled={pending} hidden={!more}>
      <div className="lb-switch" role="group" aria-label={t('targetTree')}>
        <button className="lb-btn" type="button" aria-pressed={!parent} onClick={() => choose(null)}>{t('newTarget')}</button>
        <button className="lb-btn" type="button" aria-pressed={!!parent} disabled={!trees.length}
          onClick={() => select(trees[0]!)}>{t('existingTarget')}</button>
      </div>
      {tree && parent ? <>
        <label>{t('targetTree')}<select name="treeId" value={tree.id}
          onChange={event => select(trees.find(item => item.id === event.target.value)!)}>
          {trees.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select></label>
        <label>{t('targetNode')}<select name="parentNodeId" value={parent.parentNodeId}
          onChange={event => choose({ ...parent, parentNodeId: event.target.value })}>
          {preorder(tree).map(({ node, depth }) =>
            <option key={node.id} value={node.id}>{'—'.repeat(depth)} {node.shortTitle}</option>)}
        </select></label>
        <QuestionTypeField t={t} />
      </> : <>
        <label>{t('treeTitle')}{t('autoName')}<input name="title" /></label>
        <label>{t('description')}<input name="description" /></label>
        <label>{t('cwd')}<input name="cwd" /></label>
      </>}
      <label>{t('shortTitle')}{t('autoName')}<input name="shortTitle" maxLength={60} /></label>
      {source.messageId ? <small>{t('exactCut')}</small> : <CutField t={t} />}
      <label>{t('sourceExcerpt')}<textarea name="excerpt" rows={2} value={excerpt} onChange={e => setExcerpt(e.target.value)} /></label>
    </fieldset>
    {error && <span role="alert" className="lb-error">{error}</span>}
    <footer>
      <button className="lb-btn lb-target" type="button" disabled={pending}
        title={node?.shortTitle ?? t('newTarget')} onClick={() => {
          if (node) choose(null)
          else if (trees.length) select(trees[0]!)
          setDiscover(true)
          setMore(true)
        }}>{node ? '↳ ' + node.shortTitle : '✦ ' + t('newTarget')}</button>
      <button className="lb-btn lb-options-toggle" type="button" disabled={pending}
        aria-expanded={more} onClick={() => { setDiscover(true); setMore(!more) }}>{t('options')} {more ? '▴' : '▾'}</button>
      <button className="lb-btn lb-primary" disabled={pending || !question.trim()}>
        {pending ? t('asking') : <>{t('ask')} <kbd>↵</kbd></>}
      </button>
    </footer>
  </form>
}
