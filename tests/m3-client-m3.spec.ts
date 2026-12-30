import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, onTestFinished, vi } from 'vitest'
import { layout } from '../src/client/graph/layout.js'
import { workspace } from './client-workspace.js'
import { temporary } from './fixtures.js'
import { assistant } from './note-fixture.js'
import { learningMap, modelStream } from './map-fixture.js'

async function app() {
  const ui = await workspace()
  const calls = vi.spyOn(ui.rpc, 'call')
  const settle = async () => act(async () => {
    let count: number
    do {
      count = calls.mock.calls.length
      await Promise.all(calls.mock.results.filter((_, i) => !calls.mock.calls[i]?.[3]?.aborted).map(r => r.value))
      await Promise.resolve()
    } while (count !== calls.mock.calls.length)
  })
  const press = async (selector: string) => {
    await ui.click(selector)
    await settle()
  }
  const button = async (label: string) => {
    const button = [...ui.container.querySelectorAll('button')].find(item => item.textContent === label)
    if (!button) throw new Error('Missing action: ' + label)
    expect(button.disabled).toBe(false)
    await act(async () => button.click())
    await settle()
  }
  const input = async (selector: string, value: string) => {
    const target = ui.find<HTMLInputElement | HTMLSelectElement>(selector)
    const proto = Object.getPrototypeOf(target)
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(target, value)
      target.dispatchEvent(new Event(target instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
    })
    await settle()
  }
  return { ...ui, calls, settle, press, button, input }
}

it('registers both bridge actions and preserves selection until reading it, then switches to the imported node', async () => {
  const { actions, agents, slots, selectPanel, store, find, input, calls, settle, action, dataDir, fiber, press } = await app()
  const assistantSlot = 'conversation.chat.assistant-actions'
  const selectionSlot = 'conversation.chat.selection-actions'
  expect(slots.entriesOfSlot(assistantSlot)[0]?.options.id).toBe('learnbranch-fork')
  expect(slots.entriesOfSlot(selectionSlot)[0]?.options.id).toBe('learnbranch-selection')
  const sessionId = brandString<SessionId>('ordinary')
  const reply = assistant('Original response')
  agents.options.set(sessionId, { sessionId, meta: { cwd: dataDir } })
  agents.logs.set(sessionId, [
    { type: 'turn/start', data: { turn: 1 }, seq: 0, time: 1 },
    { type: 'assistant/message', data: reply, seq: 1, time: 2 },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } }, seq: 2, time: 3 },
  ])
  const bar = document.createElement('div')
  const root = createRoot(bar)
  onTestFinished(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(action(assistantSlot, { sessionId, messageId: reply.message.id })))
  const answer = bar.querySelector<HTMLButtonElement>('button[data-learnbranch-root]')!
  expect(answer.textContent).toBe('分叉到 LearnBranch')
  await act(async () => answer.click())
  await settle()
  await press('.lb-options-toggle')
  expect(find('.lb-annotate').textContent).toContain('仅继承至选中的回答')
  expect(find<HTMLInputElement>('.lb-annotate [name=cwd]').value).toBe('')
  find<HTMLInputElement>('.lb-annotate [name=title]').value = 'Imported'
  await input('.lb-annotate [name=initialPrompt]', 'Explain')
  await press('.lb-annotate footer .lb-primary')
  const imported = store.snapshot().tree!
  expect(imported.originSource).toMatchObject({ messageId: reply.message.id, cutSeq: 2 })
  expect(selectPanel).toHaveBeenCalledExactlyOnceWith('learnbranch')
  const parent = imported.nodes[imported.rootNodeId]!
  expect(actions).toContain('retain:' + parent.sessionId)

  const order: string[] = []
  await act(async () => root.render(action(selectionSlot, {
    sessionId: parent.sessionId,
    readText: () => { order.push('read'); return 'Selection' },
    clearSelection: () => order.push('clear'), dismiss: () => order.push('dismiss'),
  })))
  const selected = bar.querySelector<HTMLButtonElement>('button[data-learnbranch-root]')!
  const pointer = new MouseEvent('pointerdown', { bubbles: true, cancelable: true })
  selected.dispatchEvent(pointer)
  expect(pointer.defaultPrevented).toBe(true)
  await act(async () => selected.click())
  await settle()
  expect(order).toEqual(['read', 'clear', 'dismiss'])
  await press('.lb-options-toggle')
  expect(find<HTMLTextAreaElement>('.lb-annotate [name=excerpt]').value).toBe('Selection')
  expect(find<HTMLSelectElement>('.lb-annotate [name=treeId]').value).toBe(imported.id)
  expect(find<HTMLSelectElement>('.lb-annotate [name=parentNodeId]').value).toBe(parent.id)
  await input('.lb-annotate [name=excerpt]', 'Edited selection')
  await input('.lb-annotate [name=shortTitle]', 'Follow-up')
  await input('.lb-annotate [name=initialPrompt]', 'Explain Follow-up')
  await press('.lb-annotate footer .lb-primary')
  const { nodeId, tree } = store.snapshot()
  expect(tree!.nodes[nodeId!]).toMatchObject({ parentId: parent.id, excerpt: 'Edited selection', shortTitle: 'Follow-up' })
  expect(calls.mock.calls.filter(([, name]) => name === 'branch/importFromChat')).toHaveLength(2)
  expect(selectPanel).toHaveBeenCalledTimes(2)
  await act(async () => fiber.dispose())
  expect(slots.entriesOfSlot(assistantSlot)).toEqual([])
  expect(slots.entriesOfSlot(selectionSlot)).toEqual([])
})

async function mapUI() {
  const ui = await app()
  const { click, submit, store, ctx } = ui
  await click('.lb-side .lb-primary')
  await submit('Map')
  const tree = store.snapshot().tree!
  const vaultPath = await temporary()
  await store.call('config/update', { vaultPath })
  await act(async () => {
    await store.writeNote(() => store.call('note/confirm', {
      treeId: tree.id, nodeId: tree.rootNodeId, markdown: 'Reviewed root',
    }))
  })
  ctx.provide('llm', { stream: modelStream(JSON.stringify(learningMap(tree.rootNodeId))) })
  return { ...ui, tree, vaultPath }
}

it('displays a generated report, navigates by sources, and prefills an open question into a real branch', async () => {
  const { press, button, store, find, tree } = await mapUI()
  async function organize() {
    await button('知识画布')
    await button('AI 会话整理')
    await button('开始 AI 整理')
    expect(find('dialog code').textContent).toContain('summaries/summary-')
    expect(find('.lb-organize').textContent).toContain('Summary of study')
    expect(find('.lb-organize ol').textContent).toContain('Start here')
  }
  await organize()
  await press('.lb-insight .lb-source-chip')
  expect(store.snapshot()).toMatchObject({ fullMap: false, nodeId: tree.rootNodeId })
  expect(store.snapshot().modal).toBeUndefined()
  await organize()
  await button('转为新子分支')
  expect(find<HTMLInputElement>('dialog [name=shortTitle]').value).toBe('Deep dive')
  expect(find<HTMLSelectElement>('dialog [name=questionType]').value).toBe('clarification')
  expect(find<HTMLTextAreaElement>('dialog [name=initialPrompt]').value).toBe('Why is it important?')
  await press('dialog footer .lb-primary')
  const { tree: next, nodeId } = store.snapshot()
  expect(next!.nodes[nodeId!]).toMatchObject({ parentId: tree.rootNodeId, shortTitle: 'Deep dive', questionType: 'clarification' })
  expect(store.snapshot().fullMap).toBe(false)
  await organize()
  await press('dialog ol button')
  expect(store.snapshot().nodeId).toBe(tree.rootNodeId)
})

it('filters, highlights, switches layout and outline, exports files and requires explicit subtree deletion', async () => {
  const { press, click, button, submit, store, input, find, container, tree, calls, vaultPath } = await mapUI()
  await click('.lb-context .lb-primary')
  await submit('Target', true)
  const id = store.snapshot().nodeId!
  await act(async () => store.edit({ treeId: tree.id, nodeId: id, learningStatus: 'uncertain' }))
  const current = store.snapshot().tree!
  const vertical = layout(current, 'vertical')
  const horizontal = layout(current, 'horizontal')
  expect(vertical.get(id)!.y).toBeGreaterThan(vertical.get(tree.rootNodeId)!.y)
  expect(horizontal.get(id)!.x).toBeGreaterThan(horizontal.get(tree.rootNodeId)!.x)
  expect(horizontal).toEqual(layout(current, 'horizontal'))
  await button('知识画布')
  await press('.lb-tools [aria-label="搜索节点"]')
  await input('.lb-filters input', 'target')
  expect(find('[data-match=true]').dataset.node).toBe(id)
  expect(find('[data-direction]').dataset.direction).toBe('horizontal')
  await button('横排')
  expect(find('[data-direction]').dataset.direction).toBe('vertical')
  await button('纲要')
  expect(find('.lb-outline [data-match=true]').dataset.node).toBe(id)
  await input('.lb-filters input', '')
  await input('.lb-filters select:first-of-type', 'confirmed')
  expect(container.querySelectorAll('.lb-outline [data-node]')).toHaveLength(1)
  await input('.lb-filters select:last-of-type', 'uncertain')
  expect(find('.lb-full').textContent).toContain('没有匹配的节点')
  await input('.lb-filters select:first-of-type', 'exploring')
  expect(find('.lb-outline [data-node]').dataset.node).toBe(id)
  await input('.lb-filters select:first-of-type', '')
  await input('.lb-filters select:last-of-type', '')
  await button('知识画布')
  await press(`[data-node="${tree.rootNodeId}"]`)
  expect(find<HTMLButtonElement>('.lb-danger').disabled).toBe(true)
  await button('生成 Canvas')
  expect(find('.lb-notice').textContent).toBe('map.canvas')
  await button('导出整支')
  await press('dialog footer .lb-primary')
  expect(await readFile(join(vaultPath, 'Map', find('.lb-notice').textContent!), 'utf8')).toContain('Reviewed root')
  await press(`[data-node="${id}"]`)
  await button('删除当前子树')
  expect(find('dialog').textContent).toContain('全部后代')
  await button('取消')
  expect(calls.mock.calls.some(([, name]) => name === 'branch/deleteSubtree')).toBe(false)
  await button('删除当前子树')
  await button('确认删除')
  expect(calls.mock.calls.filter(([, name]) => name === 'branch/deleteSubtree')).toHaveLength(1)
  expect(store.snapshot().tree!.nodes[id]).toBeUndefined()
  expect(store.snapshot().nodeId).toBe(tree.rootNodeId)
})
