import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createToolResultMessage, createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { expect, it } from 'vitest'
import { assistant, notes, simulatedModel } from './note-fixture.js'

it('isolates the current node, ignores reasoning, and keeps all drafts out of the configured Vault', async () => {
  const { add, call, branch, dataDir, vault, agents, tree } = await notes()
  add('assistant/message', assistant('ancestor'))
  const { node } = await branch()
  const ids = { treeId: tree.id, nodeId: node.id }
  const request = { ...ids, mode: 'latest' as const }
  await expect(call('note/extractDraft', request)).rejects.toThrow('learnbranch/no-content')
  const log = agents.logs.get(node.sessionId)!
  for (const answer of ['own first', 'own **latest**', '  ']) {
    log.push({ type: 'assistant/message', seq: log.length, data: assistant(answer), time: 1 })
  }
  log.push({ type: 'session/end-seed', seq: log.length, data: {}, time: 1 })
  const draft = await call('note/extractDraft', request)
  expect(draft.markdown).toBe('own **latest**')
  expect((await call('note/getDraft', ids)).source).toBe('none')
  expect((await call('tree/get', { treeId: tree.id })).tree.nodes[node.id]!.reviewStatus).toBe('exploring')
  await call('note/saveDraft', { ...ids, markdown: 'my edits' })
  expect(await call('note/getDraft', ids)).toMatchObject({ source: 'draft', markdown: 'my edits' })
  expect(await readFile(join(dataDir, 'trees', tree.id, 'drafts', node.id + '.md'), 'utf8')).toBe('my edits')
  expect(await readdir(vault)).toEqual([])
})

it('sends only visible questions and answers to the active model, excluding raw tool output and recall', async () => {
  const { add, call, ids, ctx, vault, log } = await notes()
  const stream = simulatedModel()
  ctx.provide('llm', { stream })
  ctx.provide('sessions', { get: () => ({ readEvents: async () => log, inheritedEventCount: 0 }) })
  ctx.set('agents', { get: () => ({ model: { current: () => ({ provider: 'p', model: 'live' }) } }) })
  add('user/message', createUserMessage({ content: [{ type: 'text', text: 'Question' }], source: { kind: 'user' } }))
  add('user/message', createUserMessage({
    content: [{ type: 'text', text: 'private recall' }], source: { kind: 'learnbranch-review', form: 'recall' },
  }))
  add('tool/result', { message: createToolResultMessage({
    callId: ToolCallId('tool'), content: [{ type: 'text', text: 'evidence-' + 'x'.repeat(5000) + '-tail' }], isError: false,
  }) })
  add('assistant/message', assistant('observations'))
  expect((await call('note/extractDraft', { ...ids, mode: 'summarize' })).markdown).toBe('# Summary\n\n**Evidence**')
  const request = stream.mock.calls[0]![0]
  expect(request.model).toBe('live')
  const input = JSON.stringify(request.messages)
  for (const word of ['Question', 'observations']) expect(input).toContain(word)
  expect(input).not.toMatch(/private|evidence-|-tail|工具结果/)
  expect(await readdir(vault)).toEqual([])
})

it('avoids an extra provider request when a session has only tool results', async () => {
  const { add, call, ids, ctx } = await notes()
  const stream = simulatedModel()
  ctx.provide('llm', { stream })
  add('session/end-seed', { inherited: true })
  add('tool/result', { message: createToolResultMessage({
    callId: ToolCallId('local'), content: [{ type: 'text', text: 'private file content' }], isError: false,
  }) })
  await expect(call('note/extractDraft', { ...ids, mode: 'summarize' })).rejects.toThrow('no-content')
  expect(stream).not.toHaveBeenCalled()
})

it.each(['error', 'aborted'])('discards partial model output after finish %s and keeps prior work', async finish => {
  const { call, ids, add, ctx, vault } = await notes()
  add('assistant/message', assistant('test'))
  await call('note/saveDraft', { ...ids, markdown: 'preserve' })
  const extract = () => call('note/extractDraft', { ...ids, mode: 'summarize' })
  await expect(extract()).rejects.toThrow('learnbranch/llm-unavailable')
  const stream = simulatedModel(finish)
  ctx.provide('llm', { stream })
  await expect(extract()).rejects.toThrow('learnbranch/llm-unavailable')
  expect(stream.mock.calls[0]![0].model).toBe('model')
  expect((await call('note/getDraft', ids)).markdown).toBe('preserve')
  expect(await readdir(vault)).toEqual([])
})

it('expands compact stream deltas without leaking reasoning or inherited messages', async () => {
  const { add, call, ids } = await notes()
  add('assistant/message', assistant('ancestor'))
  add('session/end-seed', { inherited: true })
  await expect(call('note/extractDraft', { ...ids, mode: 'latest' })).rejects.toThrow('learnbranch/no-content')
  add('assistant/message', {
    ...assistant(''),
    stream: [
      { type: 'reasoning-chunks', time0: 4, dt: [1], index: 0, texts: ['hidden', 'hidden'] },
      { type: 'text-chunks', time0: 6, dt: [1], index: 1, texts: ['visible', ' answer'] },
    ],
  })
  expect((await call('note/extractDraft', { ...ids, mode: 'latest' })).markdown).toBe('visible answer')
})
