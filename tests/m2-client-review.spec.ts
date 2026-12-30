import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, onTestFinished, vi } from 'vitest'
import { VaultSetupDialog } from '../src/client/components/VaultSetupDialog.js'
import { createClient } from '../src/client/rpc-client.js'
import { TreeStore } from '../src/client/store.js'
import { defaults } from '../src/shared/types.js'
import { workspace } from './client-workspace.js'
import { temporary } from './fixtures.js'
import { assistant, simulatedModel } from './note-fixture.js'

async function reviewUI() {
  const ui = await workspace()
  const { find, submit, click, store, agents, ctx, rpc } = ui
  const transport = rpc.call.bind(rpc)
  const calls = vi.spyOn(rpc, 'call')
  ctx.provide('llm', { stream: simulatedModel() })
  await click('.lb-side .lb-primary')
  await submit('Study')
  const tree = store.snapshot().tree!
  const node = tree.nodes[tree.rootNodeId]!
  const log = agents.logs.get(node.sessionId)!
  log.push({ seq: log.length, time: 4, type: 'assistant/message', data: assistant('**Latest**') })
  const draft = store.review(node)

  async function settle() {
    await act(async () => {
      await Promise.all(calls.mock.results.filter((_, i) => !calls.mock.calls[i]?.[3]?.aborted).map(result => result.value))
    })
  }
  async function button(label: string) {
    const button = [...ui.container.querySelectorAll('button')].find(element =>
      element.textContent === label || element.getAttribute('aria-label') === label || element.title === label)
    if (!button) throw new Error('Missing button ' + label)
    expect(button.disabled).toBe(false)
    await act(async () => button.click())
    await settle()
  }
  async function input(selector: string, value: string) {
    if (selector === '.lb-source') await click('.lb-note-modes [aria-label="源码"]')
    const target = find<HTMLInputElement | HTMLTextAreaElement>(selector)
    const proto = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(target, value)
      target.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  await button('审校笔记')
  expect(draft.snapshot().loaded).toBe(true)
  return { ...ui, tree, node, draft, settle, button, input, calls, transport }
}

it('extracts, previews safely and publishes to the chosen folder only after explicit confirmation', async () => {
  const { find, click, button, input, tree, draft, settle } = await reviewUI()
  const parent = await temporary()
  const vault = join(parent, 'Vault')
  await mkdir(vault)
  await button('取最新回答（零 Token）')
  expect(find('.lb-suggestion .lb-preview strong').textContent).toBe('Latest')
  await button('采用内容')
  await button('AI 综合提炼')
  expect(find('.lb-suggestion .lb-preview h1').textContent).toBe('Summary')
  expect(find('.lb-suggestion .lb-preview strong').textContent).toBe('Evidence')
  await button('追加到笔记')
  const markdown = '# My edits\n\n**Edited**\n\n<script>bad()</script>\n\n![image](https://invalid.example/x)'
  await input('.lb-source', markdown)
  await button('保存草稿')
  await click('.lb-note-modes [aria-label="预览"]')
  expect(find('.lb-note-paper .lb-preview strong').textContent).toBe('Edited')
  expect(find('.lb-note-paper .lb-preview').querySelector('script,img')).toBeNull()
  expect(find('.lb-note-settings').getAttribute('aria-expanded')).toBe('false')
  await button('笔记设置')
  await input('.lb-review-bar input.lb-control', 'Reviewed')
  await click('.lb-note-config input[type=checkbox]')
  expect(find('.lb-frontmatter').textContent).toContain('review_revision: 1')
  await click('.lb-note-settings')
  expect(find('.lb-note-settings').getAttribute('aria-expanded')).toBe('false')
  expect(await readdir(vault)).toEqual([])
  await button('确认入库')
  await settle()
  expect(find('dialog[data-learnbranch-root]').textContent).toContain('设置知识库目录')
  await input('dialog input[name=vaultPath]', parent)
  await button('浏览目录')
  await button('▸ Vault')
  expect(find('.lb-directory strong').textContent).toBe(vault)
  await button('上一级')
  await button('▸ Vault')
  await button('选中当前目录')
  await button('保存目录')
  expect(await readdir(vault)).toEqual([])
  await button('确认入库')
  const file = join(vault, tree.vaultFolderName, 'nodes/Reviewed.md')
  expect(await readFile(file, 'utf8')).toContain(markdown)
  expect(draft.snapshot().notice).toBe('published')
})

it('recalls the confirmed parent and protects external edits when returning from a child', async () => {
  const { store, find, click, submit, button, input, tree, node, agents } = await reviewUI()
  const vault = await temporary()
  await store.call('config/update', { vaultPath: vault })
  const markdown = 'Reviewed parent note'
  await input('.lb-source', markdown)
  await button('笔记设置')
  await input('.lb-review-bar input.lb-control', 'Reviewed')
  await button('确认入库')
  const file = join(vault, tree.vaultFolderName, 'nodes/Reviewed.md')
  expect(await readFile(file, 'utf8')).toContain(markdown)
  await click('.lb-context .lb-primary')
  await submit('Child', true)
  expect(find('.lb-recall summary').textContent).toBe('已注入父节点人工审校定稿（v1）')
  expect(agents.inject).toHaveBeenCalledOnce()
  await click(`[data-node="${node.id}"]`)
  await button('审校笔记')
  await writeFile(file, 'External text')
  expect(find<HTMLButtonElement>('.lb-note-foot .lb-primary').disabled).toBe(true)
  await input('.lb-source', markdown + ' new edit')
  await button('确认入库')
  expect(find('.lb-conflict').textContent).toContain('Reviewed.md')
  await button('载入磁盘版本到编辑器合并')
  await click('.lb-note-modes [aria-label="源码"]')
  expect(find<HTMLTextAreaElement>('.lb-source').value).toBe('External text')
  await input('.lb-source', 'External text + changes')
  await button('覆盖磁盘文件')
  expect(await readFile(file, 'utf8')).toContain('External text + changes')
  await writeFile(file, 'keep me')
  await button('探索对话')
  await button('审校笔记')
  expect(find('.lb-conflict').textContent).toContain('另存为新文件')
  await button('另存为新文件')
  expect(await readFile(file, 'utf8')).toBe('keep me')
  expect(await readFile(join(vault, 'Study/nodes/Reviewed-2.md'), 'utf8')).toContain('External text + changes')
})

it('stages extractions, keeps the on-disk draft intact, and requires an explicit reversible merge', async () => {
  const { button, input, draft, store, tree, node, find } = await reviewUI()
  const mine = 'My own observations'
  const disk = async () => (await store.call('note/getDraft', { treeId: tree.id, nodeId: node.id })).markdown
  await input('.lb-source', mine)
  await button('保存草稿')
  for (const label of ['取最新回答（零 Token）', 'AI 综合提炼']) {
    await button(label)
    expect(draft.snapshot().markdown).toBe(mine)
    expect(await disk()).toBe(mine)
    expect(find('.lb-suggestion').textContent).toContain('原稿未改动')
    await button('放弃建议')
  }
  await button('AI 综合提炼')
  await button('追加到笔记')
  expect(draft.snapshot().markdown).toBe(mine + '\n\n# Summary\n\n**Evidence**')
  await button('撤销合并')
  expect(draft.snapshot().markdown).toBe(mine)
  await button('取最新回答（零 Token）')
  await button('替换全文')
  expect(draft.snapshot().markdown).toBe(mine)
  await button('确认替换全文')
  expect(draft.snapshot().markdown).toBe('**Latest**')
  await button('撤销合并')
  expect(find<HTMLButtonElement>('.lb-save-button').disabled).toBe(true)
  expect(await disk()).toBe(mine)
})

it('flushes edits on switching, and late saves or reads never replace a different node', async () => {
  const { tree, node, click, submit, button, store, settle, find, input, calls, transport } = await reviewUI()
  await click('.lb-context .lb-primary')
  await submit('Child', true)
  const child = store.snapshot().nodeId!
  await button('审校笔记')
  await input('.lb-source', 'Child private text')
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await click(`[data-node="${node.id}"]`)
  await settle()
  expect(find<HTMLTextAreaElement>('.lb-source').value).toBe('')
  expect((await store.call('note/getDraft', { treeId: tree.id, nodeId: child })).markdown).toBe('Child private text')

  await input('.lb-source', 'First')
  calls.mockImplementationOnce(async (...args) => {
    expect(args[1]).toBe('note/saveDraft')
    const response = await transport(...args)
    await gate
    return response
  })
  await click('.lb-review-bar button:nth-child(3)')
  await input('.lb-source', 'Last')
  await click(`[data-node="${child}"]`)
  await act(async () => { release() })
  await settle()
  await settle()
  await click('.lb-note-modes [aria-label="源码"]')
  expect(find<HTMLTextAreaElement>('.lb-source').value).toBe('Child private text')
  expect((await store.call('note/getDraft', { treeId: tree.id, nodeId: node.id })).markdown).toBe('Last')
})

it('ignores a previous node’s draft load when it resolves after a later selection', async () => {
  const { node, click, submit, button, store, find, input, calls, transport } = await reviewUI()
  await click('.lb-context .lb-primary')
  await submit('Another', true)
  const child = store.snapshot().nodeId!
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  calls.mockImplementationOnce(async (...args) => {
    expect(args[1]).toBe('note/getDraft')
    const reply = await transport(...args)
    await gate
    return reply
  })
  await click('.lb-change-mode')
  expect(find('.lb-note-paper').textContent).toContain('正在加载')
  await click(`[data-node="${node.id}"]`)
  await act(async () => {
    await vi.waitFor(() => expect(store.review(node).snapshot().loaded).toBe(true))
  })
  await input('.lb-source', 'Root text')
  await act(async () => {
    release()
    await vi.waitFor(() => expect(store.review(store.snapshot().tree!.nodes[child]!).snapshot().loaded).toBe(true))
  })
  expect(find<HTMLTextAreaElement>('.lb-source').value).toBe('Root text')
  await button('保存草稿')
  expect((await store.call('note/getDraft', { treeId: node.treeId, nodeId: child })).source).toBe('none')
})

it.each([false, true])('keeps dirty Markdown and respects the explicit review choice (%s) when exploration changes mastery', async manual => {
  const { store, node, draft, find, input, button, calls, settle, click } = await reviewUI()
  await store.call('config/update', { vaultPath: await temporary() })
  const choose = async (selector: string, value: string) => {
    const select = find<HTMLSelectElement>(selector)
    await act(async () => {
      select.value = value
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await settle()
  }

  if (manual) {
    await button('笔记设置')
    await choose('.lb-review-bar select', 'uncertain')
  }
  await input('.lb-source', 'Keep my unsaved edits')
  // Simulate an offline autosave on exit, leaving this node's draft dirty.
  calls.mockResolvedValueOnce({ ok: false, error: { code: 'offline', message: 'offline', details: {} } })
  await button('探索对话')
  expect(calls.mock.lastCall?.[1]).toBe('note/saveDraft')
  expect(draft.snapshot().dirty).toBe(true)
  await choose('.lb-meta select', 'understood')
  expect(store.snapshot().tree!.nodes[node.id]!.learningStatus).toBe('understood')
  await button('审校笔记')

  const expected = manual ? 'uncertain' : 'understood'
  await click('.lb-note-modes [aria-label="源码"]')
  expect(find<HTMLTextAreaElement>('.lb-source').value).toBe('Keep my unsaved edits')
  await button('笔记设置')
  expect(find<HTMLSelectElement>('.lb-review-bar select').value).toBe(expected)
  await button('确认入库')
  const payload = calls.mock.calls.findLast(([, endpoint]) => endpoint === 'note/confirm')![2]
  if (manual) expect(payload).toMatchObject({ learningStatus: expected })
  else expect(payload).not.toHaveProperty('learningStatus')
  expect(store.snapshot().tree!.nodes[node.id]!.learningStatus).toBe(expected)
  expect((await store.call('note/getDraft', { treeId: node.treeId, nodeId: node.id })).markdown).toBe('Keep my unsaved edits')

  // Confirmation ends the local override. A later exploration edit wins again.
  await button('探索对话')
  await choose('.lb-meta select', 'todo')
  await button('审校笔记')
  await button('笔记设置')
  expect(find<HTMLSelectElement>('.lb-review-bar select').value).toBe('todo')
})

it('ignores stale initial configuration successes, errors and finally handlers on dialog switch or close', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  const root = createRoot(container)
  onTestFinished(async () => {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  })
  const render = async () => {
    let resolve!: (value: string) => void
    let reject!: (reason: Error) => void
    const reply = new Promise<string>((ok, fail) => { resolve = ok; reject = fail })
    let signal!: AbortSignal
    const store = new TreeStore(createClient({
      call: async (_, endpoint, _payload, requestSignal) => {
        expect(endpoint).toBe('config/get')
        signal = requestSignal!
        return { ok: true, value: { ...defaults, vaultPath: await reply } }
      },
    }))
    await act(async () => root.render(createElement(VaultSetupDialog, { store, t: key => key })))
    return { resolve, reject, signal }
  }
  const old = await render()
  const failed = await render()
  const active = await render()
  expect(old.signal.aborted).toBe(true)
  expect(failed.signal.aborted).toBe(true)
  const field = container.querySelector<HTMLInputElement>('input[name=vaultPath]')!
  await act(async () => {
    old.resolve('stale')
    failed.reject(new Error('aborted'))
  })
  expect(field.disabled).toBe(true)
  expect(field.value).toBe('')
  expect(container.querySelector('[role=alert]')).toBeNull()
  await act(async () => active.resolve('current'))
  expect(field.disabled).toBe(false)
  expect(field.value).toBe('current')
  const closing = await render()
  await act(async () => root.render(null))
  expect(closing.signal.aborted).toBe(true)
  await act(async () => closing.reject(new Error('closed')))
  expect(container.childElementCount).toBe(0)
})

it('shows a pending rename and mastery change on both surfaces before publishing, and restores reading position', async () => {
  const { store, input, find, button, node, container, click } = await reviewUI()
  const vaultPath = await temporary()
  await store.call('config/update', { vaultPath })
  await input('.lb-source', 'Keep this text')
  await button('确认入库')
  await button('实时编辑')
  const scroll = find('.lb-note-scroll')
  scroll.scrollTop = 247
  await button('笔记设置')
  expect(scroll.scrollTop).toBe(0)
  await input('.lb-note-config input.lb-control', 'Renamed')
  await act(async () => {
    const select = find<HTMLSelectElement>('.lb-note-config select')
    select.value = 'understood'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await button('笔记设置')
  expect(scroll.scrollTop).toBe(247)
  await button('查看变更')
  expect(find('.lb-property-changes').textContent).toContain('01-Study.md → Renamed.md')
  expect(find('.lb-property-changes').textContent).toContain('探索中 → 已掌握')
  expect(find('.lb-note-scroll').textContent).toContain('没有正文差异')
  await button('返回编辑')
  expect(scroll.scrollTop).toBe(247)
  await button('知识画布')
  await click('.lb-tile')
  await button('笔记')
  expect(find('.lb-quick-status .lb-property-changes').textContent).toContain('Renamed.md')
  await button('确认入库')
  expect(container.querySelector('.lb-property-changes')).toBeNull()
  expect(find<HTMLButtonElement>('.lb-quick-end .lb-primary').disabled).toBe(true)
  expect(store.snapshot().tree!.nodes[node.id]!.confirmedNote).toMatchObject({ revision: 2, fileName: 'Renamed.md' })
  expect(await readFile(join(vaultPath, 'Study/nodes/Renamed.md'), 'utf8')).toContain('learning_status: understood')
})

it('folds the unchanged part of a long note but leaves edits visible and the original text accessible', async () => {
  const { store, input, find, button, click } = await reviewUI()
  await store.call('config/update', { vaultPath: await temporary() })
  const lines = Array.from({ length: 40 }, (_, i) => 'unchanged ' + i).join('\n')
  await input('.lb-source', lines)
  await button('确认入库')
  await input('.lb-source', lines + '\n\nJust one more line.')
  await button('查看变更')
  const details = find<HTMLDetailsElement>('.lb-diff-context')
  expect(details.open).toBe(false)
  const change = find('.lb-diff [data-change=plus]')
  expect(change.textContent).toContain('Just one more line.')
  expect(details.contains(change)).toBe(false)
  await click('.lb-diff-context summary')
  expect(details.open).toBe(true)
  expect(find('.lb-diff-context pre').textContent).toContain(lines)
})

it('reveals Obsidian tags changed outside the editor even when the note body is identical', async () => {
  const { store, button, input, find, container, draft } = await reviewUI()
  const vaultPath = await temporary()
  await store.call('config/update', { vaultPath })
  await input('.lb-source', 'Same body')
  await button('确认入库')
  const file = join(vaultPath, 'Study/nodes/01-Study.md')
  const external = (await readFile(file, 'utf8')).replace('---\n', '---\ntags: [KEEP]\n')
  await writeFile(file, external)
  await button('探索对话')
  await button('审校笔记')
  expect(find('.lb-property-warning').textContent).toContain('标签')
  await button('查看磁盘差异')
  expect(find('.lb-disk-diff [data-change=minus]').textContent).toContain('tags: [KEEP]')
  expect(find('.lb-disk-diff').textContent).toContain('没有正文差异')
  expect(container.querySelector('.lb-conflict')?.textContent).not.toContain('载入磁盘版本')
  expect(draft.snapshot().markdown).toBe('Same body')
  await button('另存为新文件')
  expect(await readFile(file, 'utf8')).toBe(external)
  expect(await readFile(join(vaultPath, 'Study/nodes/01-Study-2.md'), 'utf8')).toContain('Same body')
})

it('allows a read-only disk comparison and keeps both edits if the file changes before overwrite', async () => {
  const { store, button, input, find, draft } = await reviewUI()
  const vaultPath = await temporary()
  await store.call('config/update', { vaultPath })
  await input('.lb-source', 'Initial')
  await button('确认入库')
  const file = join(vaultPath, 'Study/nodes/01-Study.md')
  await writeFile(file, 'Changed on disk')
  await input('.lb-source', 'Local draft')
  await button('确认入库')
  await button('查看磁盘差异')
  expect(find('.lb-disk-diff').textContent).toContain('Changed on disk')
  expect(draft.snapshot().markdown).toBe('Local draft')
  await writeFile(file, 'Newer version on disk')
  await button('覆盖磁盘文件')
  expect(find('.lb-conflict').textContent).toContain('已停止覆盖')
  expect(find('.lb-disk-diff').textContent).toContain('Newer version on disk')
  expect(draft.snapshot().markdown).toBe('Local draft')
  expect(await readFile(file, 'utf8')).toBe('Newer version on disk')
  await button('另存为新文件')
  expect(await readFile(file, 'utf8')).toBe('Newer version on disk')
  expect(await readFile(join(vaultPath, 'Study/nodes/01-Study-2.md'), 'utf8')).toContain('Local draft')
})
