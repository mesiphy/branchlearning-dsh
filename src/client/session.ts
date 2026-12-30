import type { Context } from '@deepseek-ai/cordis'
import type { ISessions, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ConversationBinding } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { LearningNode } from '../shared/types.js'

export function sessionAccess(ctx: Context) {
  const sessions = () => ctx.get('sessions') as unknown as ISessions | undefined
  const active = new Set<() => void>()
  ctx.effect(() => () => { for (const close of active) close() }, 'learnbranch: retained conversations')
  return {
    currentCwd() {
      const catalog = sessions()?.list?.getSnapshot()
      return catalog && Object.values(catalog.byId).find(row => row.retainedBy.mainView)?.cwd
    },
    retain(node: Pick<LearningNode, 'sessionId' | 'parentId'>): { reference: SessionReference; signal: AbortSignal; close: () => void } | undefined {
      const service = sessions()
      const ui = ctx.get('uiConversation')
      if (!service || !ui) return
      const controller = new AbortController()
      const { signal } = controller
      const reference = service.retain(node.sessionId as SessionId, {
        source: 'learnbranch', facets: { conversation: true }, signal,
      })
      let binding: ConversationBinding | undefined
      const close = () => controller.abort()
      active.add(close)
      signal.addEventListener('abort', () => {
        active.delete(close)
        try { binding?.setInheritedHistoryFolded(false) } finally { reference.release() }
      }, { once: true })
      try {
        if (node.parentId !== null) {
          binding = ui.binding(reference.binding)
          binding.setInheritedHistoryFolded(true)
        }
        return { reference, signal, close }
      } catch (error) {
        close()
        throw error
      }
    },
  }
}

export type SessionAccess = ReturnType<typeof sessionAccess>
