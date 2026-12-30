import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { Context } from '@deepseek-ai/cordis'
import * as connectionPlugin from '@deepseek-ai/dsh-client-connection'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { WebServer } from '@deepseek-ai/dsh-host-webserver'
import { expect, onTestFinished } from 'vitest'

export async function temporary() {
  await mkdir('dist', { recursive: true })
  const path = await mkdtemp(resolve('dist/learnbranch-test-'))
  onTestFinished(() => rm(path, { recursive: true, force: true }))
  return path
}

export const require = createRequire(import.meta.url)
export const host: typeof import('../src/host/index.js') = require('../lib/index.js')

// Include the rules nested inside responsive @container / @media blocks.
export function styleSelectors(rules: CSSRuleList): string[] {
  return Array.from(rules).flatMap(rule => {
    if ('selectorText' in rule) return (rule as CSSStyleRule).selectorText.split(',')
    if ('cssRules' in rule) return styleSelectors((rule as CSSGroupingRule).cssRules)
    throw new Error('Unexpected unscoped CSS rule: ' + rule.cssText)
  })
}
const { installConnection }: typeof import('@deepseek-ai/dsh-client-connection/client') =
  require('@deepseek-ai/dsh-client-connection/client')
export type Client = typeof import('../src/client/index.js')

type ModuleEntry<T> = {
  id: string
  factory: (resolve: (id: string) => unknown) => T
  meta: () => { stylesheets: { 'learnbranch.css': { text: () => string } } }
}

export function load<T>(path: string) {
  const entries: ModuleEntry<T>[] = []
  const window = { __ModuleLoader__: { load: (entry: ModuleEntry<T>) => entries.push(entry) } }
  runInNewContext(readFileSync(require.resolve(path), 'utf8'), {
    window, document, navigator, console, EventSource: globalThis.EventSource, queueMicrotask, AbortController, setTimeout, clearTimeout,
    setInterval, clearInterval, TextEncoder, TextDecoder,
  })
  expect(entries).toHaveLength(1)
  return entries[0]!
}

// Exercise both published DSH transports, including HTTP envelope validation and peer admission.
export async function startHost(prepare?: (ctx: Context) => void, initialVault?: string) {
  const dataDir = await temporary()
  const vaultPath = initialVault ?? resolve(dataDir, 'fixture-vault')
  const ctx = new Context()
  const client = new Context()
  onTestFinished(async () => {
    await client.fiber.dispose()
    await ctx.fiber.dispose()
  })
  await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
  const origin = ctx.get('webServer')!.getOrigin()
  await ctx.plugin(connectionPlugin, {})
  const connection = ctx.get('connection')!
  const auth = connection.authentication
  const token = randomUUID()
  auth.register({
    authenticate({ headers }) {
      const value = headers instanceof Headers ? headers.get('authorization') : headers.authorization
      if (value === token) return connection.browserPeer
    },
  })
  prepare?.(ctx)
  const fiber = await ctx.plugin(host, { dataDir, vaultPath })
  installConnection(client, {
    transport: {
      fetch(input, init) {
        const headers = new Headers(init.headers)
        headers.set('authorization', token)
        return fetch(new URL(input, origin), { ...init, headers })
      },
    },
  })
  const { rpc } = client.get('connection') as unknown as ConnectionHandle
  return { client, rpc, origin, fiber, dataDir, token, ctx, vaultPath }
}
