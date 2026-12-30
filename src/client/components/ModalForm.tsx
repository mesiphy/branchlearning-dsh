import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { WidgetProps } from '../locales.js'
import { useThemeAttributes } from '../theme.js'
import { messageOf } from '../store.js'

function controls(element: HTMLElement) {
  return [...element.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], summary, [tabindex]')]
    .filter(item => (item.tabIndex >= 0 || item.tagName === 'SUMMARY') && !item.matches(':disabled, [type=hidden]')
      && !item.closest('[hidden], [inert]') && (item.tagName === 'SUMMARY' || !item.closest('details:not([open])')))
}

export function cycleFocus(element: HTMLElement, event: KeyboardEvent) {
  const doc = element.ownerDocument
  const items = controls(element)
  const start = items[0] ?? element
  const end = items.at(-1) ?? element
  if (!items.includes(doc.activeElement as HTMLElement) || doc.activeElement === (event.shiftKey ? start : end)) {
    event.preventDefault()
    const next = event.shiftKey ? end : start
    next.focus()
  }
}

type DialogProps = WidgetProps & { heading: string; children: ReactNode }

export function Dialog({ store, heading, children, pending, loading }: DialogProps & {
  pending: boolean
  loading?: boolean
}) {
  const theme = useThemeAttributes(store)
  const dialog = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  const locked = useRef(pending)
  const waiting = useRef(loading)
  useLayoutEffect(() => { locked.current = pending }, [pending])
  const close = useCallback(() => {
    if (!locked.current) store.set({ modal: undefined })
  }, [store])

  useLayoutEffect(() => {
    const element = dialog.current!
    const doc = element.ownerDocument
    const trigger = doc.activeElement as HTMLElement | null
    if (element.showModal) element.showModal()
    else element.open = true
    const first = controls(element)[0] ?? element
    first.focus({ preventScroll: true })
    const handle = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault()
        event.stopPropagation()
        close()
      }
      if (event.key !== 'Tab') return
      cycleFocus(element, event)
    }
    doc.addEventListener('keydown', handle, true)
    return () => {
      doc.removeEventListener('keydown', handle, true)
      element.close?.()
      if (trigger?.isConnected && !trigger.matches(':disabled') && !trigger.closest('[inert]')) {
        trigger.focus({ preventScroll: true })
      }
    }
  }, [close])

  // The Vault form loads its first field after showModal().
  useLayoutEffect(() => {
    if (waiting.current && !loading) {
      waiting.current = false
      dialog.current?.querySelector<HTMLElement>('input:not(:disabled), textarea:not(:disabled)')?.focus()
    }
  }, [loading])

  return <dialog ref={dialog} {...theme} className="lb-modal" aria-modal="true"
    aria-labelledby={headingId} tabIndex={-1} onCancel={event => { event.preventDefault(); close() }}>
    <h2 id={headingId}>{heading}</h2>
    {children}
  </dialog>
}

export function ModalForm({
  store, t, heading, submit, children, vault, initialPrompt, disabled, action, promptFirst, introduction, promptLabel,
}: DialogProps & {
  vault?: boolean
  promptFirst?: boolean
  introduction?: ReactNode
  promptLabel?: string
  initialPrompt?: string
  action?: string
  disabled?: boolean
  submit: (fields: FormData) => Promise<void>
}) {
  const busy = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const prompt = !vault && !action && <label>{promptLabel ?? t('prompt')}
    <textarea name="initialPrompt" required rows={4} defaultValue={initialPrompt} />
  </label>
  return <Dialog store={store} t={t} pending={pending} loading={disabled} heading={heading}>
    <form onKeyDown={event => {
      if (prompt && event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
        event.preventDefault()
        event.currentTarget.requestSubmit()
      }
    }} onSubmit={async event => {
      event.preventDefault()
      if (busy.current || disabled) return
      const form = event.currentTarget
      const fields = new form.ownerDocument.defaultView!.FormData(form)
      busy.current = true
      setPending(true)
      setError('')
      try {
        await submit(fields)
      } catch (reason) {
        if (!store.promptForVault(reason)) setError(messageOf(reason))
      } finally {
        busy.current = false
        setPending(false)
      }
    }}>
      <fieldset disabled={pending || disabled}>
        {introduction}
        {promptFirst && prompt}
        {children}
        {!promptFirst && prompt}
      </fieldset>
      {error && <p className="lb-error" role="alert">{error}</p>}
      <footer>
        <button type="button" className="lb-btn" disabled={pending} onClick={() => store.set({ modal: undefined })}>{t('cancel')}</button>
        <button className="lb-btn lb-primary" disabled={pending || disabled}>
          {action ?? t(vault ? (pending ? 'saving' : 'saveVault') : (pending ? 'creating' : 'create'))}
        </button>
      </footer>
    </form>
  </Dialog>
}

export const field = (fields: FormData, name: string) => String(fields.get(name) ?? '').trim()
