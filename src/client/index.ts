import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { LearnBranchPanelIcon, type ClientConfig } from './panel.js'
import { createClient } from './rpc-client.js'
import { AssistantBridgeAction, SelectionBridgeAction } from './components/ChatBridgeActions.js'
import { ConversationSlotPanel, type LearnBranchConversationInjected } from './components/ConversationSlotPanel.js'
import { LearnBranchPanel } from './components/LearnBranchPanel.js'
import { ModalHost } from './components/ModalHost.js'
import { en, zh } from './locales.js'
import { sessionAccess } from './session.js'
import { bindTheme } from './theme.js'
import { TreeStore } from './store.js'

export const name = 'learnbranch-client'
export const inject = ['slots', 'connection', 'locale', 'layout']

export function apply(ctx: Context, config: ClientConfig = {}): void {
  // The two Connection halves share a service name. Only the Host augments Context.
  const connection = ctx.get('connection') as unknown as ConnectionHandle
  const call = createClient(connection.rpc)
  const store = new TreeStore(call, () => ctx.layout.selectPanel('learnbranch' as MainPanelId))
  const access = sessionAccess(ctx)
  bindTheme(ctx, store, config.themeMode)
  ctx.effect(() => store.connect(), 'learnbranch: live updates')
  ctx.on('connection/reset', () => { void store.refresh() })
  ctx.effect(() => ctx.locale.register('learnbranch', { zh, en }), 'learnbranch: locale')
  const t = ctx.locale.bind('learnbranch')

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: 'learnbranch',
    order: 20,
    locale: 'learnbranch',
    label: () => t('title'),
  }, LearnBranchPanelIcon))
  const conversation: LearnBranchConversationInjected = {
    openWorkspace: async (id, adopt) => ctx.get('uiWorkspace')?.openWorkspace(id, adopt),
  }
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: 'learnbranch',
    locale: 'learnbranch',
    children: { 'learnbranch.conversation': { kind: 'single', scope: 'session', inject: conversation } },
    inject: () => ({ store, access, config }),
  }, LearnBranchPanel))
  ctx.slots.inject('learnbranch.conversation', () => ctx.slots.register({
    name: 'learnbranch.conversation',
  }, ConversationSlotPanel))
  ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
    name: 'conversation.chat.assistant-actions', id: 'learnbranch-fork', locale: 'learnbranch',
    inject: () => ({ store }),
  }, AssistantBridgeAction))
  ctx.slots.inject('conversation.chat.selection-actions', () => ctx.slots.register({
    name: 'conversation.chat.selection-actions', id: 'learnbranch-selection', locale: 'learnbranch',
    inject: () => ({ store }),
  }, SelectionBridgeAction))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'learnbranch.modals', locale: 'learnbranch',
    inject: () => ({ store, access }),
  }, ModalHost))
}
