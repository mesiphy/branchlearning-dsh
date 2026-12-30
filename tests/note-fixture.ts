import { createAssistantMessage, type GenerateOptions } from '@deepseek-ai/dsh-llm'
import { vi } from 'vitest'
import { createClient } from '../src/client/rpc-client.js'
import { agentsFixture } from './agent-fixture.js'
import { startHost, temporary } from './fixtures.js'

export function assistant(text: string) {
  return {
    turn: 1, step: 1, stream: [],
    message: createAssistantMessage({
      source: { provider: 'synthetic', model: 'fixture' },
      content: [{ type: 'reasoning', text: 'private chain' }, { type: 'text', text }],
    }),
  }
}

export function simulatedModel(finish = 'stop') {
  return vi.fn(async function* (_options: GenerateOptions) {
    yield { type: 'reasoning-delta', index: 0, text: 'hidden' }
    yield { type: 'text-delta', index: 1, text: '# Summary' }
    yield { type: 'text-delta', index: 1, text: '\n\n**Evidence**' }
    yield { type: 'finish', reason: { kind: finish } }
  })
}

export async function notes(configured = true) {
  let agents!: ReturnType<typeof agentsFixture>
  const server = await startHost(ctx => { agents = agentsFixture(ctx) }, '')
  const call = createClient(server.rpc)
  const vault = await temporary()
  if (configured) await call('config/update', { vaultPath: vault })
  const { tree, rootNode } = await call('tree/create', { title: 'Study', initialPrompt: 'Why?', cwd: server.dataDir })
  const ids = { treeId: tree.id, nodeId: rootNode.id }
  const log = agents.logs.get(rootNode.sessionId)!
  const add = (type: string, data: unknown) => log.push({ type, data, seq: log.length, time: Date.now() })
  const branch = () => call('branch/create', {
    treeId: tree.id, parentNodeId: rootNode.id, initialPrompt: 'How?', shortTitle: 'Child', questionType: 'application',
  })
  return { ...server, agents, call, vault, tree, rootNode, ids, log, add, branch }
}
