import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { act } from 'react'
import { expect, it, vi } from 'vitest'
import {
  boardLayout, canPlace, cardNumbers, fitBoard, linkPath, matchingNodes, placeLinkNotes, relations, studyRoute, zoomAround,
  type BoardSettings,
} from '../src/client/graph/board.js'
import { cardPreview } from '../src/host/note-extractor.js'
import type { LearningNode, LearningTree } from '../src/shared/types.js'
import { workspace } from './client-workspace.js'
import { learningMap, modelStream } from './map-fixture.js'
import { assistant, notes } from './note-fixture.js'

const stamp = '2026-12-29T00:00:00Z'
const tree: LearningTree = {
  schemaVersion: 2, id: 'tree', createdAt: stamp, updatedAt: stamp, cwd: '/demo',
  title: 'Memory', vaultFolderName: 'Memory', rootNodeId: 'root', status: 'active',
  nodes: Object.fromEntries(Object.entries({ root: null, a: 'root', b: 'root', c: 'root', d: 'a', e: 'b', f: 'b', g: 'c' })
    .map(([id, parentId]) => [id, {
      id, parentId, treeId: 'tree', sessionId: 's-' + id, createdAt: stamp, updatedAt: stamp, initialPrompt: 'Q ' + id,
      questionType: parentId ? 'clarification' : 'root', shortTitle: id, reviewStatus: 'exploring',
      learningStatus: id === 'f' ? 'uncertain' : 'exploring', preview: id === 'f' ? 'retrieval' : undefined,
    } satisfies LearningNode])),
}
const settings: BoardSettings = { vertical: false, across: {}, down: {}, folded: [] }
const screen = { width: 1024, height: 502 }
const size = (width: number) => ({ width, height: width < 440 ? 350 : 502 })

it.each([false, true])('keeps cards apart and connects visible ancestors at all widths (vertical=%s)', vertical => {
  const prefs = { ...settings, vertical }
  for (const width of [320, 390, 598, 667, 736, 1024, 1440]) {
    const board = boardLayout(tree, size(width), prefs)
    const { spots, w, h } = board
    expect(spots.size).toBe(8)
    for (const [id, point] of spots) {
      expect(canPlace(board, id, point)).toBe(true)
      if (!point.node.parentId) continue
      const parent = spots.get(point.node.parentId)!
      expect(canPlace(board, id, parent)).toBe(false)
      expect(vertical ? point.y - parent.y : point.x - parent.x).toBeGreaterThan(vertical ? h : w)
      const path = linkPath(board, parent, point)
      expect(path).toMatch(/^M[^L]+L[^L]+L[^L]+L[^L]+$/)
      expect(path).not.toMatch(/NaN|Infinity/)
    }
    const fit = fitBoard(board, size(width))
    for (const point of spots.values()) {
      expect((point.x - w / 2) * fit.zoom + fit.x).toBeGreaterThanOrEqual(0)
      expect((point.x + w / 2) * fit.zoom + fit.x).toBeLessThanOrEqual(width)
      expect((point.y + h / 2) * fit.zoom + fit.y).toBeLessThanOrEqual(size(width).height)
    }
  }
  const folded = { ...prefs, folded: ['b'] }
  expect(boardLayout(tree, screen, folded).spots.size).toBe(6)
  const hits = matchingNodes(tree, cardNumbers(tree), 'retriev', 'uncertain', 'exploring')!
  expect([...hits]).toEqual(['f'])
  const filtered = boardLayout(tree, screen, folded, hits)
  expect([...filtered.spots.keys()]).toEqual(['root', 'b', 'f'])
  expect(filtered.spots.get('b')!.count).toBe(2)
  expect(boardLayout(tree, screen, folded, undefined, true).spots.size).toBe(8)
})

it('uses separate presentation offsets, clamps zoom and does not touch the session tree', () => {
  const first = boardLayout(tree, screen, settings)
  const spot = first.spots.get('b')!
  const shifted = boardLayout(tree, screen, { ...settings, across: { b: { x: 20, y: 10 } } })
  expect(shifted.spots.get('b')).toMatchObject({ x: spot.x + 20, y: spot.y + 10 })
  expect(tree.nodes.b!.parentId).toBe('root')
  const cam = fitBoard(first, screen)
  const anchor = { x: 73, y: 655 }
  const zoomed = zoomAround(cam, anchor, 1.25)
  expect((anchor.x - zoomed.x) / zoomed.zoom).toBeCloseTo((anchor.x - cam.x) / cam.zoom)
  expect(zoomAround(cam, anchor, 100).zoom).toBe(2.5)
  const reset = zoomAround(zoomed, anchor, .8)
  expect(reset.x).toBeCloseTo(cam.x)
  expect(reset.y).toBeCloseTo(cam.y)
})

it('keeps manual links and organizer suggestions distinct and schedules each live node once', () => {
  const plan = learningMap('d')
  plan.reviewOrder.push({ nodeId: 'd', reason: 'again' }, { nodeId: 'gone', reason: 'stale' })
  plan.keyInsights[0]!.sourceNodeIds = ['b', 'f', 'root', 'c', 'a', 'gone']
  const result = relations({ ...tree, links: [['c', 'b']] }, tree.nodes.b!, plan)
  expect([...result.manual]).toEqual(['c'])
  expect([...result.suggested]).toEqual(['a'])
  expect(studyRoute(tree, plan)).toEqual(['d', 'root', 'a', 'b', 'e', 'f', 'c', 'g'])
})

it('persists a symmetric cross-link, rejects invalid endpoints, and prunes it on subtree removal', async () => {
  const { branch, ids, call, dataDir, vault } = await notes()
  const a = (await branch()).node, b = (await branch()).node
  const input = { treeId: ids.treeId, nodeId: a.id, otherId: b.id, linked: true }
  const original = (await call('tree/get', { treeId: ids.treeId })).tree
  await call('tree/setLink', { ...input, note: 'A related idea' })
  const { tree: linked } = await call('tree/setLink', { ...input, nodeId: b.id, otherId: a.id })
  expect(linked.links).toHaveLength(1)
  expect(linked.links).toEqual([[a.id, b.id, 'A related idea']])
  expect(linked.nodes).toEqual(original.nodes)
  const disk = async () => JSON.parse(await readFile(join(dataDir, 'trees', ids.treeId, 'tree.json'), 'utf8'))
  expect((await disk()).links).toEqual(linked.links)
  expect(await readdir(vault)).toEqual([])
  await expect(call('tree/setLink', { ...input, otherId: a.id })).rejects.toThrow('bad-request')
  await expect(call('tree/setLink', { ...input, otherId: ids.nodeId })).rejects.toThrow('bad-request')
  await expect(call('tree/setLink', { ...input, otherId: 'missing' })).rejects.toThrow('not-found')
  await call('tree/setLink', { ...input, linked: false })
  expect((await disk()).links).toEqual([])
  await call('tree/setLink', { ...input, note: 'Also removed with the subtree' })
  await call('branch/deleteSubtree', { treeId: ids.treeId, nodeId: a.id })
  expect((await disk()).links).toEqual([])
})

it('allows existing pair links, reverse editing, clearing, and notes that happen to be node IDs', async () => {
  const { call, branch, ids, vault } = await notes()
  const { node: a } = await branch()
  const { node: b } = await branch()
  const { node: c } = await branch()
  const input = { treeId: ids.treeId, nodeId: a.id, otherId: b.id, linked: true }
  const pair = await call('tree/setLink', { ...input, note: '  ' })
  expect(pair.tree.links).toEqual([[a.id, b.id]])
  const { tree: annotated } = await call('tree/setLink', { ...input, nodeId: b.id, otherId: a.id, note: '  ' + c.id + '  ' })
  expect(annotated.links).toEqual([[a.id, b.id, c.id]])
  expect(relations(annotated, a).notes.get(b.id)).toBe(c.id)
  expect(relations(annotated, b).notes.get(a.id)).toBe(c.id)
  expect(relations(annotated, c).all.size).toBe(0)
  const { tree: both } = await call('tree/setLink', { ...input, otherId: c.id })
  expect(both.links).toHaveLength(2)
  const { tree: cleared } = await call('tree/setLink', { ...input, note: '' })
  expect(cleared.links).toEqual([[a.id, b.id], [a.id, c.id]])
  expect(relations(cleared, a).notes.size).toBe(0)
  expect(await readdir(vault)).toEqual([])
})

it('places notes on a visible connector without covering a card, and switches to a caption row when cramped', () => {
  const board = boardLayout(tree, screen, settings)
  const camera = fitBoard(board, screen)
  const links = [{ from: 'b', to: 'g', note: '间隔复习让长期记忆更牢固' }]
  const placed = placeLinkNotes(board, screen, camera, links)
  expect(placed).toHaveLength(1)
  const box = placed![0]!
  for (const point of board.spots.values()) {
    const dx = Math.abs(point.x * camera.zoom + camera.x - box.x)
    const dy = Math.abs(point.y * camera.zoom + camera.y - box.y)
    expect(dx >= (board.w * camera.zoom + box.width) / 2 || dy >= (board.h * camera.zoom + box.height) / 2).toBe(true)
  }
  expect(placeLinkNotes(board, size(390), camera, links)).toBeNull()
  expect(placeLinkNotes(board, screen, { ...camera, zoom: .4 }, links)).toBeNull()
  expect(placeLinkNotes(board, screen, camera, [])).toEqual([])
})

it('shows a new note on the full canvas and lets the other endpoint change it without losing the link', async () => {
  const { click, find, container, store, submit } = await workspace()
  const update = async (selector: string, value: string) => {
    const el = find<HTMLInputElement | HTMLSelectElement>(selector)
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value)
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
    })
  }
  const save = async (note: string) => {
    await update('.lb-link-editor textarea', note)
    await act(async () => {
      find('.lb-link-editor .lb-primary').click()
      await vi.waitFor(() => expect(store.snapshot().tree!.links?.[0]?.[2] ?? '').toBe(note.trim()))
    })
  }
  await click('.lb-side .lb-primary')
  await submit('Root')
  const root = store.snapshot().nodeId!
  await click('.lb-context .lb-primary')
  await submit('First', true)
  const first = store.snapshot().nodeId!
  await click('[data-node="' + root + '"]')
  await click('.lb-context .lb-primary')
  await submit('Second', true)
  const second = store.snapshot().nodeId!
  await click('.lb-modes button:first-child')
  await click('.lb-tile[data-node="' + first + '"]')
  await click('.lb-detail-tabs button:last-child')
  await update('.lb-add-link select', second)
  expect(find<HTMLTextAreaElement>('.lb-link-editor textarea').required).toBe(false)
  await save('  An example <img src=x>  ')
  await click('.lb-detail-head [aria-label="收起侧栏"]')
  expect(find('.lb-connection-note').textContent).toContain('An example <img src=x>')
  expect(container.querySelector('.lb-connection-note img')).toBeNull()
  await click('.lb-tile[data-node="' + second + '"]')
  await click('.lb-connection-note')
  expect(store.snapshot().nodeId).toBe(second)
  expect(find('.lb-link-text').textContent).toBe('An example <img src=x>')
  await click('[aria-label="编辑备注 · First"]')
  await save('Both sides')
  expect(find('.lb-connection-note').textContent).toContain('Both sides')
  await click('[aria-label="编辑备注 · First"]')
  await save('')
  expect(container.querySelector('.lb-connection-note')).toBeNull()
  expect(store.snapshot().tree!.links).toEqual([[first, second]])
  expect(find('[aria-label="补充备注 · First"]')).toBeTruthy()
})

it('reads the existing organizer report without starting a new model request or writing a new note', async () => {
  const { call, ctx, ids, branch, vault } = await notes()
  const treeId = ids.treeId
  expect(await call('tree/studyPlan', { treeId })).toEqual({ plan: null })
  const a = (await branch()).node
  await call('note/confirm', { ...ids, markdown: 'root' })
  await call('note/confirm', { treeId, nodeId: a.id, markdown: 'child' })
  const plan = learningMap(ids.nodeId)
  plan.keyInsights[0]!.sourceNodeIds.push(a.id)
  const stream = modelStream(JSON.stringify(plan))
  ctx.provide('llm', { stream })
  await call('export/organize', { treeId })
  const files = () => readdir(join(vault, 'Study', 'summaries'))
  const before = await files()
  expect((await call('tree/studyPlan', { treeId })).plan).toEqual(plan)
  expect(await files()).toEqual(before)
  await call('branch/deleteSubtree', { treeId, nodeId: a.id })
  expect((await call('tree/studyPlan', { treeId })).plan?.keyInsights).toEqual([])
  expect(stream).toHaveBeenCalledOnce()
})

it('extracts a short local preview, preserving note content and ignoring inherited turns and private reasoning', async () => {
  const { ctx, ids, call, agents, branch, add, vault } = await notes()
  add('assistant/message', assistant('ancestor'))
  const { node } = await branch()
  const ref = { ...ids, nodeId: node.id }
  expect((await call('note/readAnswer', ref)).markdown).toBeNull()
  const log = agents.logs.get(node.sessionId)!
  const content = '# A heading\n\n**A useful** [example](https://example.com)'
  log.push({ type: 'assistant/message', data: assistant(content), time: 20, seq: log.length })
  log.push({ type: 'turn/end', data: { reason: { kind: 'completed' } }, time: 21, seq: log.length })
  const session = {
    id: node.sessionId, readEvents: async () => log, inheritedEventCount: agents.options.get(node.sessionId)!.inheritedEventCount,
  } as unknown as Session
  ctx.emit('session/event', session, log.at(-1) as SessionEvent)
  const read = async () => (await call('tree/get', { treeId: ids.treeId })).tree.nodes[node.id]!
  await vi.waitFor(async () => expect((await read()).preview).toBe('A useful example'))
  expect((await call('note/readAnswer', ref)).markdown).toBe(content)
  expect(await readdir(vault)).toEqual([])
  expect((await call('note/getDraft', ref)).source).toBe('none')
  await call('note/saveDraft', { ...ref, markdown: 'Draft note' })
  expect((await read()).preview).toBe('Draft note')
  await call('note/confirm', { ...ref, markdown: '## Conclusion\n\nReviewed text' })
  expect((await read()).preview).toBe('Reviewed text')
  expect(cardPreview('a'.repeat(500))!.length).toBeLessThanOrEqual(240)
  expect(cardPreview('---\nid: private\n---\n# Hello\n~~~js\nskip()\n~~~\n**body_text**')).toBe('body_text')
  expect(cardPreview('## 标题\n这是有意义的一句话。下一句留在正文。')).toBe('这是有意义的一句话。')
})

it('opens a card, embeds its actual DSH chat, adds a child in place, and reviews without a draft write', async () => {
  const ui = await workspace()
  const { find, click, submit, store, container, rpc } = ui
  const calls = vi.spyOn(rpc, 'call')
  async function waitForDetails(text: string) {
    await vi.waitFor(async () => {
      // Opening/closing a panel cancels its reads. Wait for the active one,
      // without re-awaiting requests that were deliberately disposed.
      await act(async () => {
        await Promise.all(calls.mock.results.filter((_, i) => !calls.mock.calls[i]?.[3]?.aborted).map(r => r.value))
      })
      expect(find('.lb-detail-body').textContent).toContain(text)
    })
  }
  await click('.lb-side .lb-primary')
  await submit('Study')
  await click('.lb-modes button:first-child')
  const rootId = store.snapshot().nodeId!
  const rootSession = store.snapshot().tree!.nodes[rootId]!.sessionId
  expect(find('.lb-tile strong').textContent).toBe('Study')
  await click('.lb-tile')
  expect(find('.lb-inspector [data-session]').dataset.session).toBe(rootSession)
  await click('.lb-detail-tabs button:nth-child(2)')
  await waitForDetails('尚无笔记')
  await click('.lb-detail-tabs button:first-child')
  await click('.lb-detail-end .lb-primary')
  expect(find('.lb-origin').textContent).toContain('Study')
  await act(async () => {
    const types = container.querySelectorAll<HTMLButtonElement>('.lb-question-types button')
    Array.from(types).find(b => b.textContent === '前置概念')!.click()
  })
  await submit('Prerequisite', true)
  expect(store.snapshot().fullMap).toBe(true)
  const newId = store.snapshot().nodeId!
  const n = store.snapshot().tree!.nodes[newId]!
  expect(n.parentId).toBe(rootId)
  expect(n.questionType).toBe('prerequisite')
  expect(find('.lb-inspector [data-session]').dataset.session).toBe(n.sessionId)
  expect(container.querySelectorAll('.lb-wires path')).toHaveLength(1)
  await click('.lb-detail-head [aria-label="收起侧栏"]')
  await click('.lb-fold')
  expect(container.querySelectorAll('.lb-tile')).toHaveLength(1)
  await click('.lb-fold')
  expect(container.querySelectorAll('.lb-tile')).toHaveLength(2)
  await click('.lb-board-right [aria-label="复习路线"]')
  expect(find('.lb-stepper').children).toHaveLength(2)
  expect(container.querySelectorAll('.lb-extract')).toHaveLength(0)
  await click('.lb-detail-body .lb-outline-action')
  await waitForDetails('还没有可用的回答')
  await click('.lb-detail-end .lb-primary')
  expect(find('.lb-detail-body').textContent).toContain('Explain Prerequisite')
  expect(find('.lb-detail-body').textContent).toContain('查看结论')
  expect(calls.mock.calls.some(([, endpoint]) => ['note/saveDraft', 'note/extractDraft', 'export/organize'].includes(endpoint))).toBe(false)
})
