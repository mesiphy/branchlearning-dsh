import { act } from 'react'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { blockRanges, containsPassage, planMerge, suggestionParts } from '../src/client/note-content.js'
import { caretInBlock } from '../src/client/components/NoteBody.js'
import { createRoot } from 'react-dom/client'
import { expect, it, onTestFinished, vi } from 'vitest'
import { workspace } from './client-workspace.js'
import { temporary } from './fixtures.js'
import { assistant, notes, simulatedModel } from './note-fixture.js'

// Let React finish the requests initiated by this render before inspecting
// the next one. The destination picker loads its trees and nodes in sequence.
function watchReads(rpc: Awaited<ReturnType<typeof workspace>>['rpc']) {
  const calls = vi.spyOn(rpc, 'call')
  return async () => {
    let cursor = 0
    while (cursor < calls.mock.results.length) {
      const pending = calls.mock.results.slice(cursor)
      cursor += pending.length
      await act(async () => { await Promise.all(pending.map(r => r.value)) })
    }
  }
}

it('clips the specific answer and selection to their own draft, preserving prior edits and isolating ordinary chats', async () => {
  const { click, submit, agents, store, action, find, rpc } = await workspace()
  await click('.lb-side .lb-primary')
  await submit('Capture')
  const { tree, nodeId } = store.snapshot()
  const node = tree!.nodes[nodeId!]!
  const ids = { treeId: tree!.id, nodeId: node.id }
  await store.call('note/saveDraft', { ...ids, markdown: 'My take' })
  const log = agents.logs.get(node.sessionId)!
  const first = assistant('Earlier **answer**')
  for (const msg of [first, assistant('Latest')]) {
    log.push({ type: 'assistant/message', seq: log.length, data: msg, time: 1 })
  }
  const bar = document.createElement('div')
  const root = createRoot(bar)
  onTestFinished(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(action('conversation.chat.assistant-actions',
    { sessionId: node.sessionId, messageId: first.message.id })))
  const clip = () => bar.querySelector<HTMLButtonElement>('button.lb-clip')!.click()
  const disk = async () => (await store.call('note/getDraft', ids)).markdown
  await act(async () => {
    clip()
    await vi.waitFor(async () => expect(await disk()).toBe('My take\n\nEarlier **answer**'))
  })
  expect(find('.lb-clip-notice').textContent).toContain('Capture')
  await act(async () => {
    clip()
    await vi.waitFor(() => expect(store.snapshot().clipResult?.duplicate).toBe(true))
  })
  expect(await disk()).toBe('My take\n\nEarlier **answer**')
  expect(find('.lb-clip-notice').textContent).toContain('已有')
  const order: string[] = []
  await act(async () => root.render(action('conversation.chat.selection-actions', {
    sessionId: node.sessionId, readText: () => { order.push('read'); return 'Chosen words' },
    clearSelection: () => order.push('clear'), dismiss: () => order.push('dismiss'),
  })))
  await act(async () => {
    clip()
    await vi.waitFor(async () => expect(await disk()).toBe('My take\n\nEarlier **answer**\n\nChosen words'))
  })
  expect(order).toEqual(['read', 'clear', 'dismiss'])
  const settle = watchReads(rpc)
  await act(async () => store.clip({ sessionId: 'ordinary', excerpt: 'Unrelated' }))
  await settle()
  expect(store.snapshot().modal?.kind).toBe('clip')
  expect(find<HTMLSelectElement>('dialog label:last-of-type select').value).toBe(node.id)
  expect(await disk()).not.toContain('Unrelated')
  await click('dialog footer button:first-child')
  expect(store.snapshot().nodeId).toBe(node.id)
  expect(store.snapshot().tree!.nodes[node.id]!.confirmedNote).toBeUndefined()
})

it('stays in chat after a clip and opens the precise receiving note on demand even across trees', async () => {
  const { store, submit, click, find, selectPanel, dataDir } = await workspace()
  await click('.lb-side .lb-primary')
  await submit('First')
  const previous = store.snapshot().nodeId
  const { rootNode } = await store.call('tree/create', { title: 'Target', initialPrompt: 'Other?', cwd: dataDir })
  await act(async () => store.clipInto({ sessionId: 'ordinary', excerpt: 'A passage for another tree' }, rootNode))
  expect(store.snapshot().nodeId).toBe(previous)
  expect(selectPanel).not.toHaveBeenCalled()
  await click('.lb-clip-open')
  await act(async () => { await vi.waitFor(() => {
    expect(store.snapshot()).toMatchObject({ treeId: rootNode.treeId, nodeId: rootNode.id, mode: 'review', fullMap: false })
    expect(store.review(rootNode).snapshot().loaded).toBe(true)
  }) })
  expect(selectPanel).toHaveBeenCalledWith('learnbranch')
  expect(find('.lb-live').textContent).toContain('A passage for another tree')
  expect(store.snapshot().clipResult).toBeUndefined()
  expect(store.snapshot().tree!.nodes[rootNode.id]!.confirmedNote).toBeUndefined()
})

it('does not silently substitute the latest answer for a missing or inherited message', async () => {
  const { branch, add, call, rootNode } = await notes()
  const parent = assistant('Parent')
  add('assistant/message', parent)
  const { node } = await branch()
  for (const ref of [{ sessionId: rootNode.sessionId, messageId: 'missing' },
    { sessionId: node.sessionId, messageId: parent.message.id }]) {
    await expect(call('note/readMessage', ref)).rejects.toThrow('learnbranch/not-found')
  }
})

it('edits, previews, autosaves and publishes in the canvas drawer without leaving the branch', async () => {
  const { click, find, submit, store, rpc } = await workspace()
  await click('.lb-side .lb-primary')
  await submit('Inline')
  const node = store.snapshot().tree!.nodes[store.snapshot().nodeId!]!
  const ids = { treeId: node.treeId, nodeId: node.id }
  await store.call('config/update', { vaultPath: await temporary() })
  await click('.lb-modes button:first-child')
  await click('.lb-tile')
  await click('.lb-detail-tabs button:nth-child(2)')
  const draft = store.review(node)
  await act(async () => { await vi.waitFor(() => expect(draft.snapshot().loaded).toBe(true)) })
  await click('.lb-quick-tools .lb-btn:last-child')
  await act(async () => {
    const el = find<HTMLTextAreaElement>('.lb-quick-source')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, 'My **inline** draft')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click('.lb-quick-tools .lb-btn:last-child')
  expect(find('.lb-quick-note .lb-preview strong').textContent).toBe('inline')
  await click('.lb-detail-head [aria-label="收起侧栏"]')
  await act(async () => { await vi.waitFor(() => expect(draft.snapshot().dirty).toBe(false)) })
  expect((await store.call('note/getDraft', ids)).markdown).toBe('My **inline** draft')
  await click('.lb-tile')
  await click('.lb-detail-tabs button:nth-child(2)')
  await act(async () => { await vi.waitFor(() => expect(draft.snapshot().loaded).toBe(true)) })
  const afterPublish = watchReads(rpc)
  await click('.lb-quick-end .lb-primary')
  await act(async () => { await vi.waitFor(() => expect(draft.snapshot().notice).toBe('published')) })
  await afterPublish()
  expect(find<HTMLButtonElement>('.lb-quick-end .lb-primary').disabled).toBe(true)
  expect(store.snapshot()).toMatchObject({ fullMap: true, nodeId: ids.nodeId })
  expect((await store.call('note/getDraft', ids)).source).toBe('confirmed')
})

it('shows only local visible conversation text, and can summarize one older answer in isolation', async () => {
  const { call, ids, ctx, add, branch } = await notes()
  const user = (value: string) => createUserMessage({ content: [{ type: 'text', text: value }], source: { kind: 'user' } })
  const first = assistant('chosen answer')
  add('user/message', user('my question'))
  add('user/message', createUserMessage({
    content: [{ type: 'text', text: 'hidden recall' }], source: { kind: 'learnbranch-review', form: 'recall' },
  }))
  add('assistant/message', first)
  add('turn/end', { turn: 2, reason: { kind: 'completed' } })
  add('assistant/message', assistant('later answer'))
  const transcript = await call('note/sources', ids)
  expect(transcript.turns[0]).toMatchObject({ question: 'my question', number: 2, complete: true })
  expect(transcript.turns[1]!.complete).toBe(false)
  expect(JSON.stringify(transcript)).not.toMatch(/private chain|hidden recall/)
  const { node } = await branch()
  expect(JSON.stringify(await call('note/sources', { ...ids, nodeId: node.id }))).not.toContain('chosen answer')
  const stream = simulatedModel()
  ctx.provide('llm', { stream })
  await call('note/extractDraft', { ...ids, mode: 'summarize', messageId: first.message.id })
  expect(JSON.stringify(stream.mock.calls[0]![0].messages)).toContain('chosen answer')
  expect(JSON.stringify(stream.mock.calls[0]![0].messages)).not.toContain('later answer')
  expect((await call('note/getDraft', ids)).source).toBe('none')
})

it('uses lossless ranges for live Markdown edits across Chinese text, code, tables, and lists', () => {
  const body = '# 笔记\n\n想法 📚\n\n~~~ts\nconst n = 2\n~~~\n\n|a|b|\n|-|-|\n|1|2|\n\n- a\n- b\n'
  const blocks = blockRanges(body)
  expect(blocks.map(b => body.slice(b.start, b.end))).toEqual([
    '# 笔记', '想法 📚', '~~~ts\nconst n = 2\n~~~', '|a|b|\n|-|-|\n|1|2|', '- a\n- b',
  ])
  const block = blocks[1]!
  expect(body.slice(0, block.start) + '新想法' + body.slice(block.end)).toBe(body.replace('想法 📚', '新想法'))
})

it('previews only completed new turns and never advances past the reviewed snapshot', async () => {
  const { ctx, ids, call, add } = await notes()
  const reply = (turn: number, content: string) => {
    add('turn/start', { turn })
    add('user/message', createUserMessage({ content: [{ type: 'text', text: content }], source: { kind: 'user' } }))
    add('assistant/message', { ...assistant('answer to ' + content), turn })
    add('turn/end', { turn, reason: { kind: 'completed' } })
  }
  reply(2, 'old material')
  const stream = simulatedModel()
  ctx.provide('llm', { stream })
  await call('note/confirm', { ...ids, markdown: 'My reviewed baseline' })
  await expect(call('note/extractDraft', { ...ids, mode: 'incremental' })).rejects.toThrow('no-content')
  expect(stream).not.toHaveBeenCalled()
  reply(3, 'new material')
  add('turn/start', { turn: 4 })
  add('assistant/message', { ...assistant('incomplete'), turn: 4 })
  const result = await call('note/extractDraft', { ...ids, mode: 'incremental' })
  expect(result.through).toBe(3)
  const input = JSON.stringify(stream.mock.calls[0]![0].messages)
  expect(input).toContain('new material')
  expect(input).not.toMatch(/old material|private chain|incomplete|baseline/)
  expect(await call('note/getDraft', ids)).toMatchObject({ source: 'confirmed', markdown: 'My reviewed baseline' })
  add('turn/end', { turn: 4, reason: { kind: 'completed' } })
  const published = await call('note/confirm', { ...ids, markdown: 'My reviewed baseline + updates', reviewedThrough: result.through })
  expect(published.node.confirmedNote?.lastSyncedTurn).toBe(3)
  expect(published.node.reviewStatus).toBe('outdated')
  await expect(call('note/markReviewed', { ...ids, revision: 1, through: 4 })).rejects.toThrow('conflict')
  const acknowledged = await call('note/markReviewed', { ...ids, revision: 2, through: 4 })
  expect(acknowledged.node.confirmedNote).toMatchObject({ revision: 2, lastSyncedTurn: 4 })
  expect(acknowledged.node.reviewStatus).toBe('confirmed')
})

it('repeated publish does not alter the Vault or acknowledge unreviewed turns; metadata changes still publish', async () => {
  const { ids, call, add, vault, tree } = await notes()
  const payload = { ...ids, markdown: 'Unchanged body', fileName: 'Study.md' }
  const first = await call('note/confirm', payload)
  const state = async () => Promise.all(['nodes/Study.md', 'index.md', 'map.canvas'].map(async path => {
    const file = join(vault, tree.vaultFolderName, path)
    return [await readFile(file, 'utf8'), (await stat(file)).mtimeMs]
  }))
  const before = await state()
  add('turn/start', { turn: 2 })
  add('turn/end', { turn: 2, reason: { kind: 'completed' } })
  const repeat = await call('note/confirm', { ...payload, reviewedThrough: 2 })
  expect(repeat.unchanged).toBe(true)
  expect(repeat.node.confirmedNote).toEqual(first.node.confirmedNote)
  expect(await state()).toEqual(before)
  const changed = await call('note/confirm', { ...payload, learningStatus: 'understood' })
  expect(changed.node.confirmedNote).toMatchObject({ revision: 2, lastSyncedTurn: 1 })
  expect(changed.node.reviewStatus).toBe('outdated')
  await call('note/saveDraft', { ...ids, markdown: 'Private edit' })
  await call('note/saveDraft', { ...ids, markdown: payload.markdown })
  expect((await call('note/getDraft', ids)).source).toBe('confirmed')
  expect((await call('tree/get', { treeId: ids.treeId })).tree.nodes[ids.nodeId]!.reviewStatus).toBe('outdated')
})

it('autosaves user text while the model is still generating, without committing the suggestion', async () => {
  const { click, submit, ctx, store, agents } = await workspace()
  await click('.lb-side .lb-primary')
  await submit('Async')
  const node = store.snapshot().tree!.nodes[store.snapshot().nodeId!]!
  const log = agents.logs.get(node.sessionId)!
  log.push({ seq: log.length, time: 9, type: 'assistant/message', data: assistant('Source') })
  const draft = store.review(node)
  const ids = { treeId: node.treeId, nodeId: node.id }
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  ctx.provide('llm', { async *stream() {
    await promise
    yield { type: 'text-delta', text: 'AI candidate' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  } })
  const close = draft.open()
  await vi.waitFor(() => expect(draft.snapshot().loaded).toBe(true))
  const generating = draft.extract('summarize')
  await act(async () => {
    draft.edit('Keep me')
    await vi.waitFor(() => expect(draft.snapshot().dirty).toBe(false), { timeout: 3000 })
    expect(draft.snapshot().generating).toBe('summarize')
  })
  expect((await store.call('note/getDraft', ids)).markdown).toBe('Keep me')
  resolve()
  await generating
  expect(draft.snapshot().proposal?.markdown).toBe('AI candidate')
  expect(draft.snapshot().markdown).toBe('Keep me')
  close()
})

it('reviews a proposed increment section by section, can undo it, and keeps the watermark when only part is accepted', async () => {
  const { store, click, submit, ctx, agents, container, find, rpc } = await workspace()
  await click('.lb-side .lb-primary')
  await submit('Changes')
  const node = store.snapshot().tree!.nodes[store.snapshot().nodeId!]!
  const ids = { treeId: node.treeId, nodeId: node.id }
  await store.call('config/update', { vaultPath: await temporary() })
  await act(async () => {
    await store.writeNote(() => store.call('note/confirm', { ...ids, markdown: 'Handwritten' }))
  })
  const log = agents.logs.get(node.sessionId)!
  log.push({ type: 'assistant/message', seq: log.length, time: 9, data: assistant('Additional details') })
  log.push({ type: 'turn/end', seq: log.length, time: 10, data: { turn: 2, reason: { kind: 'completed' } } })
  ctx.provide('llm', {
    async *stream() {
      yield { type: 'text-delta', text: '## A\n\nFirst idea\n\n## B\n\nOther idea' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  const draft = store.review(node)
  const settle = watchReads(rpc)
  await click('.lb-modes button:last-child')
  await settle()
  expect(container.querySelector('.lb-delta')).toBeTruthy()
  expect(container.querySelector('.lb-note-config')).toBeNull()
  expect(find<HTMLButtonElement>('.lb-note-foot .lb-primary').disabled).toBe(true)
  await click('.lb-delta > div button')
  await act(async () => { await vi.waitFor(() => expect(draft.snapshot().proposal?.through).toBe(2)) })
  await click('.lb-proposal-part:nth-of-type(2) input')
  await click('.lb-modes button:first-child')
  await click('.lb-tile')
  await click('.lb-detail-tabs button:nth-child(2)')
  await act(async () => { await vi.waitFor(() => expect(draft.snapshot().loaded).toBe(true)) })
  expect(find<HTMLInputElement>('.lb-proposal-part:nth-of-type(2) input').checked).toBe(false)
  await click('.lb-quick-end .lb-outline-action')
  await act(async () => { await vi.waitFor(() => expect(draft.snapshot().loaded).toBe(true)) })
  expect(find<HTMLInputElement>('.lb-proposal-part:nth-of-type(2) input').checked).toBe(false)
  await click('.lb-suggestion-head button')
  expect(find('.lb-diff').textContent).toContain('First idea')
  expect(find('.lb-diff').textContent).not.toContain('Other idea')
  expect(container.querySelector('.lb-diff [data-change=minus]')).toBeNull()
  await click('.lb-suggestion .lb-primary')
  expect(draft.snapshot().markdown).toBe('Handwritten\n\n## A\n\nFirst idea')
  expect(draft.snapshot().reviewedThrough).toBeUndefined()
  await click('[aria-label="撤销合并"]')
  expect(draft.snapshot().markdown).toBe('Handwritten')
  expect(find<HTMLButtonElement>('.lb-note-foot .lb-primary').disabled).toBe(true)
  await click('.lb-delta > div button')
  await act(async () => { await vi.waitFor(() => expect(draft.snapshot().proposal?.through).toBe(2)) })
  await click('.lb-suggestion .lb-primary')
  expect(draft.snapshot().reviewedThrough).toBe(2)
  await click('.lb-note-foot .lb-primary')
  await act(async () => { await vi.waitFor(() => expect(draft.snapshot().notice).toBe('published')) })
  expect(store.snapshot().tree!.nodes[node.id]!.confirmedNote).toMatchObject({ revision: 2, lastSyncedTurn: 2 })
  expect(container.querySelector('.lb-delta')).toBeNull()
})

it('only skips complete matching passages and counts existing sections toward the reviewed batch', () => {
  const first = '## A\n\nFirst choice'
  const second = '## B\n\nSecond choice'
  const markdown = first + '\n\n' + second
  const proposal = { mode: 'incremental' as const, markdown, parts: suggestionParts(markdown), skipped: new Set<number>() }
  const mine = 'My own paragraph\n\n' + first
  const result = planMerge(mine, proposal)
  expect(result.merged).toBe(mine + '\n\n' + second)
  expect(result.complete).toBe(true)
  expect(result.duplicate).toEqual([true, false])
  expect(planMerge(result.merged, proposal).hasNew).toBe(false)
  expect(containsPassage('before\r\n\r\n' + first, first)).toBe(true)
  expect(containsPassage('~~~\n\n' + first + '\n\n~~~', first)).toBe(false)
  expect(containsPassage('First choice elsewhere', 'First choice')).toBe(false)
})

it('puts the cursor in the clicked text run, accounting for Markdown delimiters and non-BMP characters', () => {
  const block = document.createElement('div')
  block.innerHTML = '<p>记忆 📝 <strong>记忆</strong> 练习</p>'
  const offsetNode = block.querySelector('strong')!.firstChild!
  const source = '记忆 📝 **记忆** 练习'
  const old = Object.getOwnPropertyDescriptor(document, 'caretPositionFromPoint')
  Object.defineProperty(document, 'caretPositionFromPoint', { configurable: true, value: () => ({ offsetNode, offset: 1 }) })
  try {
    expect(caretInBlock(block, source, 1, 2)).toBe(source.lastIndexOf('记忆') + 1)
  } finally {
    if (old) Object.defineProperty(document, 'caretPositionFromPoint', old)
    else Reflect.deleteProperty(document, 'caretPositionFromPoint')
  }
})
