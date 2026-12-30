import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { expect, it, vi } from 'vitest'
import { eventsPath, LearnBranchEventSchema } from '../src/shared/rpc-contract.js'
import { notes } from './note-fixture.js'

it('injects a confirmed parent after fork cleanup and before the first prompt, even when only the cache remains', async () => {
  const { branch, agents, call, ids, vault, dataDir } = await notes()
  const first = await branch()
  expect(first.node.injectedParentNoteRev).toBeUndefined()
  expect(agents.inject).not.toHaveBeenCalled()
  const confirmed = await call('note/confirm', { ...ids, markdown: 'Verified v1' })
  await call('note/saveDraft', { ...ids, markdown: 'Not reviewed' })
  agents.projection.plan.pending = true
  agents.order.length = 0
  const second = await branch()
  expect(agents.order.slice(0, 7)).toEqual([
    'agent/pre-step', 'inbox.clear', 'session/title', 'mount:default', 'plan/mode', 'inject', 'followup',
  ])
  expect(agents.inject).toHaveBeenCalledWith(expect.objectContaining({
    source: { kind: 'learnbranch-review', form: 'recall' },
    content: [{ type: 'text', text: expect.stringContaining('Verified v1') }],
  }))
  expect(second.node.injectedParentNoteRev).toBe(1)
  const stored = JSON.parse(await readFile(join(dataDir, 'trees', ids.treeId, 'tree.json'), 'utf8'))
  expect(stored.nodes[second.node.id].injectedParentNoteRev).toBe(1)
  const path = join(vault, 'Study', confirmed.relativePath)
  await writeFile(path, 'Newer disk body')
  await branch()
  expect(JSON.stringify(agents.inject.mock.calls.at(-1))).toContain('Verified v1')
  expect(JSON.stringify(agents.inject.mock.calls)).not.toContain('Newer disk body')
  await rm(path)
  await branch()
  expect(JSON.stringify(agents.inject.mock.calls.at(-1))).toContain('Verified v1')
  expect(JSON.stringify(agents.inject.mock.calls)).not.toContain('Not reviewed')
})

it('rolls back the new mapping, tree files and Agent on injection failure, and admits the next fork', async () => {
  const { branch, agents, call, ids, dataDir } = await notes()
  const { tree } = await call('note/confirm', { ...ids, markdown: 'Verified' })
  const file = join(dataDir, 'trees', ids.treeId, 'tree.json')
  const before = await readFile(file)
  agents.inject.mockImplementationOnce(() => { throw new Error('rejected recall') })
  await expect(branch()).rejects.toThrow('learnbranch/internal')
  expect(await readFile(file)).toEqual(before)
  expect((await call('tree/get', { treeId: ids.treeId })).tree).toEqual(tree)
  expect(agents.dispose).toHaveBeenCalledOnce()
  expect(agents.prompts).toHaveLength(1)
  expect(Object.keys((await branch()).tree.nodes)).toHaveLength(2)
})

it('marks only confirmed nodes with new local turns outdated and publishes both events without touching the Vault', async () => {
  const { ctx, call, ids, branch, agents, vault, origin, token } = await notes()
  const { node } = await branch()
  const ref = { ...ids, nodeId: node.id }
  const confirmed = await call('note/confirm', { ...ref, markdown: 'Reviewed' })
  expect(confirmed.node.confirmedNote?.lastSyncedTurn).toBe(1)
  const disk = join(vault, 'Study', confirmed.relativePath)
  const index = join(vault, 'Study', 'index.md')
  const before = await Promise.all([readFile(disk), readFile(index)])
  const response = await fetch(origin + eventsPath, { headers: { authorization: token } })
  const reader = response.body!.getReader()
  const decode = new TextDecoder()
  expect(decode.decode((await reader.read()).value)).toBe(': connected\n\n')
  const log = agents.logs.get(node.sessionId)!
  const readEvents = vi.fn(async () => [...log])
  const session = {
    id: node.sessionId, readEvents, inheritedEventCount: agents.options.get(node.sessionId)!.inheritedEventCount,
  } as unknown as Session
  const emit = (target: Session) => ctx.emit('session/event', target, log.at(-1) as SessionEvent)
  emit({ ...session, id: 'other' } as Session)
  emit(session)
  const current = async () => (await call('tree/get', { treeId: ids.treeId })).tree.nodes[node.id]!
  await vi.waitFor(() => expect(readEvents).toHaveBeenCalledOnce())
  expect((await current()).reviewStatus).toBe('confirmed')
  log.push({ type: 'turn/start', data: { turn: 2 }, time: 9, seq: log.length })
  log.push({ type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } }, time: 10, seq: log.length })
  emit(session)
  emit(session)
  let buffer = ''
  while (buffer.split('\n\n').length < 3) buffer += decode.decode((await reader.read()).value)
  const events = buffer.trim().split('\n\n').map(frame => LearnBranchEventSchema.parse(JSON.parse(frame.split('data: ')[1]!)))
  expect(events).toMatchObject([{ type: 'node/outdated', ...ref }, { type: 'tree/updated', treeId: ids.treeId }])
  expect((await current()).reviewStatus).toBe('outdated')
  expect(readEvents).toHaveBeenCalledTimes(2)
  expect(await Promise.all([readFile(disk), readFile(index)])).toEqual(before)
  await reader.cancel()
})
