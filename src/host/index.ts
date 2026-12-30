import type { Context } from '@deepseek-ai/cordis'
import { channel } from '../shared/rpc-contract.js'
import { BranchSessionAdapter } from './branch-session.js'
import { Config, type HostConfig } from './config.js'
import { NoteExtractor } from './note-extractor.js'
import { EventStream } from './events.js'
import { diagnosticCode } from './error.js'
import { installPromptPolicy } from './prompt-policy.js'
import { createHandler } from './rpc-server.js'
import { TitleGenerator } from './title-generator.js'
import { StateStore } from './state-store.js'

export { Config }
export const name = 'learnbranch'
export const inject = ['connection']

export async function apply(ctx: Context, config: HostConfig = Config()): Promise<void> {
  const warn = (message: string) => ctx.logger.warn(message)
  const store = new StateStore(config, new BranchSessionAdapter(ctx), warn)
  await store.init()
  const policy = ctx.inject(['systemPrompt'], scope => installPromptPolicy(scope, store))
  if (ctx.get('systemPrompt')) await policy

  const events = new EventStream()
  const extractor = new NoteExtractor(ctx)
  const titles = new TitleGenerator(ctx, store, events, warn)
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'turn/end') return
    void store.finishTurn(session, event.seq).then(update => {
      if (!update) return
      const { outdated, ...ref } = update
      if (outdated) events.broadcast({ type: 'node/outdated', ...ref })
      events.broadcast({ type: 'tree/updated', treeId: update.treeId, updatedAt: update.updatedAt })
    }).catch(error => warn(`LearnBranch turn/end: ${diagnosticCode(error)}`))
  }, { global: true })
  ctx.effect(() => () => events.close(), 'learnbranch: streams')
  ctx.effect(() => () => titles.dispose(), 'learnbranch: titles')
  ctx.effect(() => ctx.connection.fetch.register(events.route), 'learnbranch: events')
  ctx.effect(() => ctx.connection.rpc.handle(channel, createHandler(store, events, extractor, titles, warn)), 'learnbranch: RPC')
}
