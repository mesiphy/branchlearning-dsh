import { JSDOM } from 'jsdom'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { buildClient, PLATFORM_MODULES } from './build-client.mjs'

for (const entry of ['lib/index.js', 'lib/client.js']) {
  execFileSync(process.execPath, ['--check', entry], { stdio: 'inherit' })
}

assert.match(await readFile('lib/index.js', 'utf8'), /from "yaml"/, 'Host must import yaml externally')
const source = await readFile('lib/client.js', 'utf8')
assert.ok(source.startsWith('window.__ModuleLoader__.load('), 'Missing DSH loader')
assert.match(source, /id: 'dsh-learnbranch'/)
assert.doesNotMatch(source, /react(-dom|-jsx-runtime)?\.(development|production)|__CLIENT_INTERNALS_DO_NOT_USE/)
assert.ok(source === await buildClient(), 'Stale or modified lib/client.js')

const registrations = []
const window = { __ModuleLoader__: { load: entry => registrations.push(entry) } }
const dom = new JSDOM()
runInNewContext(source, { window, document: dom.window.document, URL, TextDecoder, TextEncoder })
assert.equal(registrations.length, 1)
const [entry] = registrations
assert.equal(entry.id, 'dsh-learnbranch')
const css = entry.meta().stylesheets['learnbranch.css'].text()
assert.match(css, /\[data-learnbranch-root\]/)

const require = createRequire(import.meta.url)
const used = new Set()
const plugin = entry.factory(id => {
  assert.ok(PLATFORM_MODULES.includes(id), `Unexpected external: ${id}`)
  used.add(id)
  return require(id)
})
for (const id of ['react', 'react/jsx-runtime', 'zod']) {
  assert.ok(used.has(id), `Expected an external require for ${id}`)
}
assert.equal(plugin.name, 'learnbranch-client')
assert.equal(typeof plugin.apply, 'function')
assert.ok(!('Config' in plugin))
dom.window.close()
console.log(`Host and Client syntax OK, ${entry.id} loader and stylesheet OK, externals: ${[...used].join(', ')}`)
