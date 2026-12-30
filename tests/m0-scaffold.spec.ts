import { readFileSync } from 'node:fs'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import { act, createElement, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { parse } from 'yaml'
import manifest from '../package.json'
import { createClient } from '../src/client/rpc-client.js'
import { defaults, LearningNodeSchema, LearningTreeSchema } from '../src/shared/types.js'
import { host, load, require, startHost, styleSelectors, type Client } from './fixtures.js'

describe('Host configuration and v2 schemas', () => {
  it('ships both module entries, their declarations, and the named Host patch', () => {
    expect(manifest.dsh.manifestVersion).toBe(1)
    expect(manifest.dsh.bundle.listedByDefault).toBe(true)
    expect(manifest.dsh.client.platform).toBe('web')
    for (const id of manifest.dsh.client.inject) {
      expect(manifest.devDependencies).toHaveProperty(id, '0.3.0-rc.4')
      expect(manifest.peerDependencies).toHaveProperty(id, manifest.engines.dsh)
    }
    const patch: unknown = parse(readFileSync(manifest.dsh.bundle.patch, 'utf8'))
    expect(patch).toEqual([{ insert: [{ id: host.name, name: manifest.name }] }])
    for (const entry of Object.values(manifest.exports)) {
      expect(readFileSync(entry.types, 'utf8')).toContain('function apply(')
      expect(readFileSync(entry.default).length).toBeGreaterThan(0)
    }
  })

  it('wraps only the four display fields in volatile references', () => {
    expect(host.name).toBe('learnbranch')
    expect(host.inject).toEqual(['connection'])
    const config = host.Config({})
    expect(config.vaultPath).toBe('')
    expect(config.dataDir).toBe('')
    expect(config.maxNodesPerTree.get()).toBe(50)
    expect(config.autoTitle.get()).toBe(true)
    expect(host.Config({ autoTitle: false }).autoTitle.get()).toBe(false)
    expect(config.defaultAutoCanvas.get()).toBe(true)
    expect(config.themeMode.get()).toBe('host')
    expect(host.Config({ themeMode: 'watercolor' }).themeMode.get()).toBe('watercolor')
  })

  it.each([
    { maxNodesPerTree: 0 }, { maxNodesPerTree: -10 }, { maxNodesPerTree: 1.5 },
    { maxNodesPerTree: '100' }, { themeMode: 'neon' }, { defaultAutoCanvas: 'false' },
    { dataDir: 42 }, { vaultPath: true },
  ])('rejects invalid plugin config %j', input => {
    expect(() => Reflect.apply(host.Config, undefined, [input])).toThrow()
  })

  it('validates v2 tree, source, review snapshot, and node constraints', () => {
    const timestamp = '2026-12-19T00:00:00Z'
    const node = {
      id: 'root', treeId: 'tree', parentId: null, sessionId: 'session',
      shortTitle: 'Rust', initialPrompt: 'What is borrowing?', questionType: 'root',
      learningStatus: 'understood', reviewStatus: 'confirmed', createdAt: timestamp, updatedAt: timestamp,
      confirmedNote: {
        revision: 1, fileName: '01-rust.md', contentSha256: 'a'.repeat(64),
        confirmedAt: timestamp, lastSyncedTurn: 1,
      },
    }
    const tree = {
      schemaVersion: 2, id: 'tree', title: 'Rust', rootNodeId: 'root', cwd: '/work',
      vaultFolderName: 'rust', status: 'active', createdAt: timestamp, updatedAt: timestamp,
      originSource: { sessionId: 'source', cutSeq: 4 }, nodes: { root: node },
    }
    expect(LearningTreeSchema.parse(tree)).toEqual(tree)
    expect(LearningTreeSchema.safeParse({ ...tree, schemaVersion: 1 }).success).toBe(false)
    for (const changes of [
      { shortTitle: 'A'.repeat(61) }, { forkCutSeq: -1 }, { questionType: 'other' },
      { reviewStatus: 'invalid' }, { confirmedNote: { ...node.confirmedNote, contentSha256: 'bad' } },
    ]) {
      expect(LearningNodeSchema.safeParse({ ...node, ...changes }).success).toBe(false)
    }
  })
})

describe('/learnbranch RPC', () => {
  it('requires authentication, preserves partial updates, and removes its route on unload', async () => {
    const { origin, rpc, fiber, dataDir, vaultPath } = await startHost()
    const call = createClient(rpc)
    const url = origin + '/learnbranch/health/ping'
    expect((await fetch(url)).status).toBe(401)
    expect(await call('health/ping', {})).toEqual({
      version: '0.1.0', status: 'ok',
      config: { maxNodesPerTree: 50, defaultAutoCanvas: true, autoTitle: true, themeMode: 'host' },
    })
    expect(await call('config/get', {})).toEqual({ ...defaults, dataDir, vaultPath })
    const updated = await call('config/update', { themeMode: 'watercolor', defaultAutoCanvas: false })
    expect(updated).toEqual({
      ...defaults, dataDir, vaultPath, themeMode: 'watercolor', defaultAutoCanvas: false,
    })
    await call('config/update', { maxNodesPerTree: 85 })
    expect(await call('config/get', {})).toEqual({ ...updated, maxNodesPerTree: 85 })
    expect((await call('health/ping', {})).config.maxNodesPerTree).toBe(85)
    await fiber.dispose()
    expect((await fetch(url)).status).toBe(404)
  })

  it('returns structured wire errors and never partially applies invalid patches', async () => {
    const { rpc, dataDir, vaultPath } = await startHost()
    for (const [endpoint, payload] of [
      ['config/update', {}], ['config/update', { maxNodesPerTree: 0 }],
      ['config/update', { themeMode: 'watercolor', extra: true }],
      ['config/update', { autoTitle: 'false' }], ['config/update', { defaultAutoCanvas: 'false' }], ['config/update', { vaultPath: 2 }],
      ['config/get', null], ['health/ping', { leak: true }],
    ] as const) {
      expect(await rpc.call('/learnbranch', endpoint, payload)).toMatchObject({
        ok: false, error: { code: 'learnbranch/bad-request', message: expect.any(String), details: { issues: expect.any(Array) } },
      })
    }
    expect(await rpc.call('/learnbranch', 'tree/delete', {})).toMatchObject({
      ok: false, error: { code: 'learnbranch/unknown-endpoint', details: { endpoint: 'tree/delete' } },
    })
    expect(await rpc.call('/learnbranch', 'config/get', {})).toEqual({
      ok: true, value: { ...defaults, dataDir, vaultPath },
    })
  })

  it('refuses malformed successes and reports Host errors to the caller', async () => {
    const call = createClient({
      call: async (_, endpoint) => endpoint === 'config/get'
        ? { ok: true, value: {} }
        : { ok: false, error: { code: 'learnbranch/forbidden', message: 'Denied', details: {} } },
    })
    await expect(call('config/get', {})).rejects.toThrow()
    await expect(call('health/ping', {})).rejects.toThrow('learnbranch/forbidden')
  })
})

describe('Client bundle', () => {
  it('loads via the DSH factory and provides scoped CSS through metadata', () => {
    const entry = load<Client>('../lib/client.js')
    expect(entry.id).toBe('dsh-learnbranch')
    const mockRequire = vi.fn((id: string) => require(id))
    const plugin = entry.factory(mockRequire)
    expect(plugin.name).toBe('learnbranch-client')
    expect(plugin.inject).toEqual(['slots', 'connection', 'locale', 'layout'])
    expect(plugin).not.toHaveProperty('Config')
    expect(new Set(mockRequire.mock.calls.map(([id]) => id))).toEqual(new Set(['react', 'react/jsx-runtime', 'zod']))
    const css = entry.meta().stylesheets['learnbranch.css'].text()
    expect(css).toContain('--dsw-alias-')
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
    onTestFinished(() => style.remove())
    const selectors = styleSelectors(style.sheet!.cssRules)
    expect(selectors.length).toBeGreaterThan(0)
    for (const selector of selectors) {
      expect(selector.trim()).toMatch(/^\[data-learnbranch-root\]/)
    }
  })

  it('registers through DSH Slots and Locale, runs both RPCs on click, and cleans up', async () => {
    const { client, rpc, vaultPath } = await startHost()
    const core = load<typeof import('@deepseek-ai/dsh-client-ui-slots/client')>(
      '@deepseek-ai/dsh-client-ui-slots/client',
    ).factory(require)
    const { SlotRegistry } = load<typeof import('@deepseek-ai/dsh-client-ui-renderer/client')>(
      '@deepseek-ai/dsh-client-ui-renderer/client',
    ).factory(id => id === '@deepseek-ai/dsh-client-ui-slots/client' ? core : require(id))
    // Locale's settings UI is outside this standalone dictionary registry.
    const { LocaleRuntime } = load<typeof import('@deepseek-ai/dsh-client-locale/client')>(
      '@deepseek-ai/dsh-client-locale/client',
    ).factory(id => id === '@deepseek-ai/dsh-client-ui-primitives/client' ? {} : require(id))
    const locale = new LocaleRuntime(client)
    locale.setLocale('zh')
    client.provide('locale', locale)
    client.provide('layout', {})
    const slots = new SlotRegistry(client)
    const plugin = load<Client>('../lib/client.js').factory(require)
    const limit = createSnapshotStore<number | undefined>(undefined)
    const fiber = await client.plugin(plugin, {
      maxNodesPerTree: { get: limit.getSnapshot, getSnapshot: limit.getSnapshot, subscribe: limit.subscribe },
    })
    // Simulate the shell declaring the two slots after the plugin has loaded.
    slots.register({
      name: 'root',
      children: {
        'sidebar.panellist': { kind: 'list', scope: 'root' },
        main: { kind: 'keyed', scope: 'root' },
      },
    }, (_props: PropsRenderSlots<'main' | 'sidebar.panellist'>) => null)

    const [nav] = slots.entriesOfSlot('sidebar.panellist')
    expect(nav).toMatchObject({ locale: 'learnbranch', options: { id: 'learnbranch', order: 20 } })
    expect(core.resolveSlotLabel(nav!.options.label)).toBe('LearnBranch')
    const [main] = slots.entriesOfSlot('main')
    expect(main).toMatchObject({ locale: 'learnbranch', options: { key: 'learnbranch' } })
    const t = locale.bind('learnbranch')
    locale.setLocale('en')
    expect(t('ready')).toBe('Plugin ready')
    locale.setLocale('zh')
    expect(t('ready')).toBe('插件已就绪')

    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const container = document.createElement('div')
    const root = createRoot(container)
    onTestFinished(async () => {
      await act(() => root.unmount())
      vi.unstubAllGlobals()
    })
    const panel = main!.component as ComponentType<Record<string, unknown>>
    await act(() => root.render(createElement(panel, { ...main!.inject!(), t })))
    expect(container.textContent).toContain('插件已就绪')
    expect(container.textContent).toContain('50')
    await act(() => limit.set(31))
    expect(container.textContent).toContain('31')
    const button = container.querySelector<HTMLButtonElement>('.lb-panel button')!
    expect(button.textContent).toBe('测试 Host RPC 连接')
    const calls = vi.spyOn(rpc, 'call')
    await act(async () => {
      button.click()
      await Promise.all(calls.mock.results.map(result => result.value))
    })
    expect(calls.mock.calls.map(([path, endpoint]) => [path, endpoint])).toEqual([
      ['/learnbranch', 'health/ping'], ['/learnbranch', 'config/get'],
    ])
    expect(container.textContent).toContain('连接成功 · v0.1.0 · ok')
    expect(container.textContent).toContain('50')
    expect(container.textContent).not.toContain(vaultPath)
    await fiber.dispose()
    expect(slots.entriesOfSlot('sidebar.panellist')).toEqual([])
    expect(slots.entriesOfSlot('main')).toEqual([])
    expect(t('ready')).toBe('ready')
  })
})
