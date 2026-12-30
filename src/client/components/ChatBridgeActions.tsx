import type { AssistantActionOwnerProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { SelectionActionOwnerProps } from '@deepseek-ai/dsh-message-quotes/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { GitBranchPlus, NotebookPen } from 'lucide-react'
import { useThemeAttributes } from '../theme.js'
import type { WidgetProps } from '../locales.js'

type Action = WidgetProps & Pick<PropsRuntime<'conversation.chat.assistant-actions'>, 'sessionId'>

export function AssistantBridgeAction({ sessionId, messageId, t, store }: Action & AssistantActionOwnerProps) {
  const theme = useThemeAttributes(store)
  return <><button {...theme} className="lb-bridge lb-bridge-answer" type="button" title={t('forkHere')} aria-label={t('forkHere')} onClick={() =>
    store.set({ modal: { kind: 'annotate', source: { sourceSessionId: sessionId, messageId } } })
  }><GitBranchPlus aria-hidden size={16}/><span>{t('forkHere')}</span></button>
    <button {...theme} type="button" title={t('addToNote')} aria-label={t('addToNote')} className="lb-bridge lb-bridge-answer lb-clip"
      onClick={() => store.clip({ sessionId, messageId })}><NotebookPen aria-hidden size={16}/><span>{t('addToNote')}</span></button>
  </>
}

function selectionBounds(button: HTMLButtonElement) {
  let rect: DOMRect | undefined
  try {
    const selection = button.ownerDocument.defaultView?.getSelection()
    if (selection?.rangeCount) rect = selection.getRangeAt(0).getBoundingClientRect()
  } catch { /* A detached range or a DOM without range geometry. */ }
  const { top, left, bottom, right, width, height } = rect && (rect.width > 0 || rect.height > 0)
    ? rect : button.getBoundingClientRect()
  return { top, left, bottom, right, width, height }
}

export function SelectionBridgeAction({
  sessionId, readText, clearSelection, dismiss, t, store,
}: Action & SelectionActionOwnerProps) {
  const theme = useThemeAttributes(store)
  return <><button {...theme} className="lb-bridge" type="button"
    onPointerDown={event => event.preventDefault()}
    onClick={event => {
      const excerpt = readText()?.trim()
      if (!excerpt) return
      const anchorRect = selectionBounds(event.currentTarget)
      clearSelection()
      dismiss()
      store.set({ modal: { kind: 'annotate', anchorRect, source: { sourceSessionId: sessionId, excerpt } } })
    }}>{t('forkSelection')}</button>
    <button {...theme} className="lb-bridge lb-clip" type="button" onPointerDown={event => event.preventDefault()}
      onClick={() => {
        const excerpt = readText()?.trim()
        if (!excerpt) return
        clearSelection()
        dismiss()
        store.clip({ sessionId, excerpt })
      }}>{t('clipSelection')}</button>
  </>
}
