import { memo, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Plus } from 'lucide-react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { blockRanges } from '../note-content.js'
import type { WidgetProps } from '../locales.js'
import type { DraftState } from '../review.js'

export const MarkdownBody = memo(function MarkdownBody({ value }: { value: string }) {
  return <Markdown remarkPlugins={[remarkGfm]} skipHtml disallowedElements={['img']}>{value}</Markdown>
})

type EditorProps = Pick<WidgetProps, 't'> & {
  value: string; disabled: boolean; onEdit: (text: string) => void
}

// Locate the clicked text run within its Markdown source, accounting for
// headings, emphasis, and repeated words. Don't guess on unsupported markup.
export function caretInBlock(block: HTMLElement, source: string, x: number, y: number) {
  const doc = block.ownerDocument
  const position = doc.caretPositionFromPoint?.(x, y)
  const range = !position && doc.caretRangeFromPoint?.(x, y)
  const target = position?.offsetNode ?? (range && range.startContainer)
  const offset = position?.offset ?? (range && range.startOffset)
  if (!target || typeof offset !== 'number' || !block.contains(target)) return
  const walker = doc.createTreeWalker(block, 4 /* SHOW_TEXT */)
  let cursor = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const content = node.textContent ?? ''
    const start = source.indexOf(content, cursor)
    if (start === -1) continue
    if (node === target) return start + Math.min(offset, content.length)
    cursor = start + content.length
  }
}

// Only follow a deliberate merge/clip, never a background save or keystroke.
export function useRevealAddition(ref: RefObject<HTMLDivElement | null>, state: DraftState) {
  const { beforeApply, markdown, loaded } = state
  useLayoutEffect(() => {
    const container = ref.current
    if (!container || !loaded || beforeApply === undefined || beforeApply === markdown) return
    const appended = !!beforeApply && markdown.startsWith(beforeApply)
    const offset = appended ? beforeApply.length : 0
    const target = Array.from(container.querySelectorAll<HTMLElement>('[data-note-offset]'))
      .find(el => Number(el.dataset.noteOffset) >= offset)
    if (target) {
      target.scrollIntoView?.({ block: 'start' })
      if (!target.ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        target.animate?.([{ backgroundColor: 'var(--lb-tint)' }, { backgroundColor: 'transparent' }], { duration: 1600 })
      }
    } else {
      const area = container.querySelector<HTMLTextAreaElement>('.lb-source, .lb-quick-source')
      const scroller = area ?? container
      scroller.scrollTop = appended ? scroller.scrollHeight : 0
    }
  }, [ref, loaded, markdown, beforeApply])
}

function WritingBlock({ value, onEdit, disabled, t, onDone, caret }: EditorProps & { onDone: () => void; caret?: number }) {
  const input = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = input.current!
    el.focus({ preventScroll: true })
    const pos = caret ?? el.value.length
    el.setSelectionRange(pos, pos)
    el.scrollIntoView?.({ block: 'nearest' })
  }, [caret])
  useLayoutEffect(() => {
    const el = input.current!
    el.style.height = 'auto'
    el.style.height = Math.max(50, el.scrollHeight + 2) + 'px'
  }, [value])
  return <textarea className="lb-block-source" ref={input} aria-label={t('editBlock')}
    value={value} onChange={e => onEdit(e.target.value)} onBlur={e => {
      // Clicking another paragraph must not tear down its pointer target
      // between mousedown and click.
      if (!(e.relatedTarget as HTMLElement | null)?.closest?.('.lb-editable-block, .lb-new-paragraph')) onDone()
    }} disabled={disabled}
    onKeyDown={e => {
      if (e.nativeEvent.isComposing) return
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
        e.preventDefault()
        e.stopPropagation()
        e.currentTarget.blur()
      }
    }}/>
}

type EditRange = { start: number; tail: number; empty?: boolean; caret?: number }

function Paragraphs({ value, offset, total, startAt, disabled, t, edit }: Omit<EditorProps, 'onEdit'> & {
  offset: number; total: number; startAt: number; edit: (range: EditRange) => void
}) {
  const ranges = useMemo(() => blockRanges(value), [value])
  return ranges.map(({ start, end }, i) => {
    const open = (caret?: number) => !disabled && edit({ start: offset + start, tail: total - offset - end, caret })
    return <div className="lb-editable-block" key={start} role="button" aria-disabled={disabled} data-note-offset={offset + start}
      tabIndex={disabled ? -1 : 0} aria-label={t('editBlock') + ' ' + (i + startAt)} title={t('chooseBlock')}
      onClick={e => {
        const selection = e.currentTarget.ownerDocument.getSelection()
        if ((e.target as HTMLElement).closest('a') || (selection && !selection.isCollapsed && e.currentTarget.contains(selection.anchorNode))) return
        open(e.detail ? caretInBlock(e.currentTarget, value.slice(start, end), e.clientX, e.clientY) : undefined)
      }}
      onKeyDown={e => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open() }
      }}>
      <MarkdownBody value={value.slice(start, end)}/>
    </div>
  })
}

export function LiveBody({ t, value, disabled, onEdit }: EditorProps) {
  const [range, setRange] = useState<EditRange>()
  const before = range ? value.slice(0, range.start) : value
  const after = range ? value.slice(value.length - range.tail) : ''
  const text = range ? value.slice(range.start, value.length - range.tail) : ''
  const middle = range?.empty && text.startsWith('\n\n') ? text.slice(2) : text
  const prefixCount = useMemo(() => after ? blockRanges(before).length : 0, [before, after])
  if (!range && !value.trim()) return <textarea className="lb-source lb-first-line" disabled={disabled} aria-label={t('noteWriting')}
    placeholder={t('pickFromChat')} value={value} onChange={e => onEdit(e.target.value)}
    onFocus={() => setRange({ start: 0, tail: 0 })}/>
  const shared = { t, total: value.length, disabled, edit: setRange }
  return <div className="lb-preview lb-live">
    {before && <Paragraphs {...shared} value={before} offset={0} startAt={1}/>}
    {range && <WritingBlock key={range.start} t={t} disabled={disabled} caret={range.caret} value={middle} onEdit={next => {
      const separator = range.empty && next && before ? '\n\n' : ''
      onEdit(before + separator + next + after)
    }} onDone={() => setRange(undefined)}/>}
    {after && <Paragraphs {...shared} value={after} offset={value.length - after.length} startAt={prefixCount + 2}/>}
    {!range?.empty && <button className="lb-btn lb-new-paragraph" disabled={disabled}
      onClick={() => setRange({ start: value.length, tail: 0, empty: true })}><Plus size={14}/>{t('newParagraph')}</button>}
  </div>
}
