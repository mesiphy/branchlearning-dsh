import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { ConversationViewsProps, WorkspaceSelectedHandler } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'

export interface LearnBranchConversationInjected {
  openWorkspace: WorkspaceSelectedHandler
}

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    learnbranch: unknown
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    'learnbranch.conversation': { kind: 'single'; scope: 'session'; inject: LearnBranchConversationInjected }
  }
}

function FixedChatConversationView({ renderSlot }: ConversationViewsProps) {
  return <>{renderSlot('conversation.session', { view: 'chat' })}</>
}

export function ConversationSlotPanel({
  sessionId, useSession, useConversation, useSessions, renderFactorySlot, openWorkspace,
}: PropsRuntime<'learnbranch.conversation'> & PropsRenderFactories) {
  const session = useSession(value => value)
  const hasTarget = useConversation(value => value.activeTargets.size > 0)
  const blank = useSessions(state => state.byId[sessionId]?.blank)
  const idle = !hasTarget && !session.running && !session.promptAttempted && (session.blank || session.awaitingFirstTurn)
  const hero = idle && (session.openState === 'open' || blank === true)
  const phase = hero ? 'hero' : idle && session.openState === 'loading' ? 'settling' : 'active'
  return renderFactorySlot('conversation.content', {
    variant: 'embedded', phase, hero, onWorkspaceSelected: openWorkspace,
  }, { slots: { views: FixedChatConversationView } })
}
