import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type { StateStore } from './state-store.js'

const name = 'learnbranch:policy'
const retirement = 'The previous LearnBranch exploration policy no longer applies. Follow this session’s own instructions.'
const policy = [
  'You are exploring a node of a LearnBranch learning tree. Treat this branch as an independent line of inquiry.',
  'Use read-only investigation by default. Do not modify workspace files or run mutating commands unless explicitly asked in this branch.',
  'Explain the reasoning, evidence and open questions in a structured form suitable for study notes.',
].join('\n')

export function installPromptPolicy(ctx: Context, store: Pick<StateStore, 'findBySessionId'>) {
  ctx.systemPrompt.section({
    name, order: ctx.systemPrompt.getSectionOrder('PLAN_POLICY') + 2, retirement,
    text: ({ session }) => session && store.findBySessionId(session.id) ? policy : '',
  })
  ctx.on('system-prompt/assemble', async (_, { session }, next) => {
    // Run after downstream middleware too: sidechat assigns its own replacement.
    const result = await next()
    const owned = session && store.findBySessionId(session.id)
    for (const section of result.sections) {
      if (section.name === name) section.replacement = section.text ? '' : retirement
      if (owned && section.name === 'sidechat:policy') {
        section.text = ''
        section.replacement = ''
      }
    }
    return result
  })
}
