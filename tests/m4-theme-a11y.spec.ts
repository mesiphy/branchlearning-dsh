import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ThemeSnapshot } from '@deepseek-ai/dsh-client-ui-theme/client'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, onTestFinished, vi } from 'vitest'
import manifest from '../package.json'
import { workspace } from './client-workspace.js'
import { load, styleSelectors, type Client } from './fixtures.js'
import { simulatedModel } from './note-fixture.js'

async function key(key: string, shiftKey = false) {
  const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true })
  await act(async () => { document.activeElement!.dispatchEvent(event) })
  return event.defaultPrevented
}

it('follows the optional DSH palette and persists the local mode across panel, modal and chat actions', async () => {
  const ui = await workspace({ active: { colorScheme: 'dark' }, revision: 3 })
  const { find, click, action, client, store, dataDir } = ui
  const bar = document.createElement('div')
  document.body.append(bar)
  const root = createRoot(bar)
  onTestFinished(async () => {
    await act(async () => root.unmount())
    bar.remove()
  })
  await act(async () => root.render(action('conversation.chat.assistant-actions', { sessionId: 's', messageId: 'm' })))
  const panel = find('.lb-workspace')
  expect(panel.dataset).toMatchObject({ lbScheme: 'dark', lbRevision: '3', lbTheme: 'host' })
  await click('.lb-theme')
  await act(async () => { await vi.waitFor(() => expect(store.theme().saving).toBe(false)) })
  expect(JSON.parse(await readFile(join(dataDir, 'settings.json'), 'utf8')).themeMode).toBe('watercolor')
  await click('.lb-side .lb-primary')
  const surfaces = [panel, bar.querySelector('button')!, find('dialog')]
  for (const element of surfaces) expect(element.dataset).toMatchObject({ lbTheme: 'watercolor', lbScheme: 'dark' })
  await act(async () => client.emit('theme/change', { active: { colorScheme: 'light' }, revision: 4 } as ThemeSnapshot))
  for (const element of surfaces) {
    expect(element.dataset).toMatchObject({ lbTheme: 'watercolor', lbScheme: 'light', lbRevision: '4' })
  }
  await key('Escape')
  await click('.lb-theme')
  await act(async () => { await vi.waitFor(() => expect(store.theme().saving).toBe(false)) })
  expect(panel.dataset.lbTheme).toBe('host')
  expect((await store.call('config/get', {})).themeMode).toBe('host')
})

it('applies the mode before RPC settlement, rolls back a failed update and ignores a stale restore', async () => {
  const { rpc, store, find, click } = await workspace()
  const transport = rpc.call.bind(rpc)
  const calls = vi.spyOn(rpc, 'call')
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  calls.mockImplementationOnce(async (...args) => {
    const value = await transport(...args)
    await gate
    return value
  })
  const old = store.restoreTheme('host')
  await click('.lb-theme')
  await act(async () => { await vi.waitFor(() => expect(store.theme().saving).toBe(false)) })
  await act(async () => { release(); await old })
  expect(store.theme().mode).toBe('watercolor')
  let fail!: () => void
  calls.mockImplementationOnce(() => new Promise(resolve => {
    fail = () => resolve({ ok: false, error: { code: 'offline', message: 'offline', details: {} } })
  }))
  await click('.lb-theme')
  expect(find('.lb-workspace').dataset.lbTheme).toBe('host')
  expect(store.theme().saving).toBe(true)
  await act(async () => fail())
  expect(find('.lb-workspace').dataset.lbTheme).toBe('watercolor')
  expect(find('[role=alert]').textContent).toContain('offline')
})

it('focuses the first field, cycles Tab in both directions and returns focus on Escape', async () => {
  const { find, click, container } = await workspace()
  const trigger = find('.lb-side .lb-primary')
  trigger.focus()
  await click('.lb-side .lb-primary')
  const dialog = find('dialog')
  expect(dialog.getAttribute('aria-modal')).toBe('true')
  expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)).toBe(find('dialog h2'))
  const first = find('dialog textarea[name=initialPrompt]')
  const last = find('dialog footer .lb-primary')
  expect(document.activeElement).toBe(first)
  expect(await key('Tab', true)).toBe(true)
  expect(document.activeElement).toBe(last)
  expect(await key('Tab')).toBe(true)
  expect(document.activeElement).toBe(first)
  expect(await key('Escape')).toBe(true)
  expect(container.querySelector('dialog')).toBeNull()
  expect(document.activeElement).toBe(trigger)
})

it.each(['organize', 'canvas', 'subtree'])('opens directory setup from %s without charging the model', async endpoint => {
  const { click, submit, find, ctx, store } = await workspace()
  const stream = simulatedModel()
  ctx.provide('llm', { stream })
  await click('.lb-side .lb-primary')
  await submit('Study')
  await click('.lb-toggle-right')
  await click('.lb-expand')
  if (endpoint === 'organize') {
    await click('.lb-full .lb-actions .lb-primary')
    await click('dialog .lb-organize > button')
  } else if (endpoint === 'canvas') {
    await click('.lb-actions button:nth-child(2)')
  } else {
    await click('.lb-actions button:nth-child(3)')
    await click('dialog footer .lb-primary')
  }
  await act(async () => { await vi.waitFor(() => expect(store.snapshot().modal?.kind).toBe('vault')) })
  expect(find('dialog h2').textContent).toBe('设置知识库目录')
  expect(find('dialog input[name=vaultPath]')).toBeDefined()
  expect(stream).not.toHaveBeenCalled()
  await key('Escape')
})

it('ships the MIT license, both entries, lint gate and scoped dark and watercolor CSS', async () => {
  expect(manifest.files).toEqual(expect.arrayContaining(['LICENSE', 'lib', 'README.md', 'cordis.patch.yml']))
  expect(manifest.license).toBe('MIT')
  expect(await readFile('LICENSE', 'utf8')).toContain('Permission is hereby granted, free of charge')
  expect(manifest.scripts.check).toBe('npm run lint && npm run typecheck && npm test && npm run verify:bundle')
  const css = load<Client>('../lib/client.js').meta().stylesheets['learnbranch.css'].text()
  expect(css).toContain('var(--dsh-frame-leading-clearance')
  const style = document.createElement('style')
  style.textContent = css
  document.head.append(style)
  onTestFinished(() => style.remove())
  const selectors = styleSelectors(style.sheet!.cssRules)
  for (const selector of selectors) expect(selector.trim()).toMatch(/^\[data-learnbranch-root\]/)
  expect(selectors.some(s => s.includes('data-lb-theme') && s.includes('watercolor') && s.includes('dark'))).toBe(true)
})

it('does not dismiss a pending form on Escape, and releases its focus lock after submission', async () => {
  const { store, find, click, container } = await workspace()
  let finish!: () => void
  const wait = new Promise<void>(resolve => { finish = resolve })
  const create = vi.spyOn(store, 'createTree').mockImplementationOnce(async () => {
    await wait
    store.set({ modal: undefined })
  })
  const trigger = find('.lb-side .lb-primary')
  trigger.focus()
  await click('.lb-side .lb-primary')
  find<HTMLInputElement>('dialog [name=title]').value = 'Temporary'
  find<HTMLTextAreaElement>('dialog [name=initialPrompt]').value = 'Example'
  await click('dialog footer .lb-primary')
  expect(create).toHaveBeenCalledOnce()
  await key('Escape')
  expect(container.querySelector('dialog[open]')).not.toBeNull()
  await act(async () => finish())
  expect(container.querySelector('dialog')).toBeNull()
  expect(document.activeElement).toBe(trigger)
})
