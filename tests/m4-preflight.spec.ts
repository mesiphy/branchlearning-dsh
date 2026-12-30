import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { FileTransaction } from '../src/host/files.js'
import { VaultExporter } from '../src/host/vault-exporter.js'
import { learningMap, modelStream } from './map-fixture.js'
import { temporary } from './fixtures.js'
import { notes } from './note-fixture.js'

it.each(['unset', 'foreign'] as const)('does not spend tokens for a %s Vault', async state => {
  const { ctx, ids, tree, call, vault } = await notes(state === 'foreign')
  const stream = modelStream(JSON.stringify(learningMap(ids.nodeId)))
  ctx.provide('llm', { stream })
  await call('note/saveDraft', { ...ids, markdown: 'real input for an otherwise valid request' })
  const folder = join(vault, tree.vaultFolderName)
  if (state === 'foreign') {
    await mkdir(folder)
    await writeFile(join(folder, 'index.md'), 'other owner')
  }
  await expect(call('export/organize', { treeId: tree.id, includeUnconfirmed: true })).rejects
    .toThrow(state === 'unset' ? 'learnbranch/vault-not-configured' : 'learnbranch/conflict')
  expect(stream).not.toHaveBeenCalled()
  if (state === 'foreign') {
    expect(await readdir(folder)).toEqual(['index.md'])
    expect(await readFile(join(folder, 'index.md'), 'utf8')).toBe('other owner')
  } else expect(await readdir(vault)).toEqual([])
})

it('checks index ownership a second time after model generation', async () => {
  const { ctx, ids, tree, call, vault } = await notes()
  await call('note/saveDraft', { ...ids, markdown: 'draft' })
  const folder = join(vault, tree.vaultFolderName)
  ctx.provide('llm', {
    async *stream() {
      await mkdir(folder)
      await writeFile(join(folder, 'index.md'), 'created during generation')
      yield { type: 'text-delta', index: 0, text: JSON.stringify(learningMap(ids.nodeId)) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  await expect(call('export/organize', { treeId: tree.id, includeUnconfirmed: true })).rejects.toThrow('learnbranch/conflict')
  expect(await readdir(folder)).toEqual(['index.md'])
  expect(await readFile(join(folder, 'index.md'), 'utf8')).toBe('created during generation')
})

it('uses the actual reserved-name directory for both note and summary Canvas paths', async () => {
  const { call, ids, vault } = await notes()
  const { tree } = await call('note/confirm', { ...ids, markdown: 'verified', fileName: 'Root.md' })
  const legacy = { ...tree, vaultFolderName: 'CON', latestSummaryFile: 'summaries/report.md' }
  await mkdir(join(vault, '_CON/nodes'), { recursive: true })
  await mkdir(join(vault, '_CON/summaries'))
  await writeFile(join(vault, '_CON/nodes/Root.md'), 'verified')
  await writeFile(join(vault, '_CON/summaries/report.md'), 'report')
  await FileTransaction.run(tx => new VaultExporter(vault, legacy).canvas(tx))
  const canvas = JSON.parse(await readFile(join(vault, '_CON/map.canvas'), 'utf8'))
  expect(canvas.nodes).toMatchObject([{ file: '_CON/nodes/Root.md' }, { file: '_CON/summaries/report.md' }])
})

it('does not publish into either directory if the Vault changes during generation', async () => {
  const { ctx, ids, call, vault } = await notes()
  const other = await temporary()
  await call('note/saveDraft', { ...ids, markdown: 'draft' })
  ctx.provide('llm', {
    async *stream() {
      await call('config/update', { vaultPath: other })
      yield { type: 'text-delta', index: 0, text: JSON.stringify(learningMap(ids.nodeId)) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  await expect(call('export/organize', { treeId: ids.treeId, includeUnconfirmed: true })).rejects.toThrow('learnbranch/conflict')
  expect(await readdir(vault)).toEqual([])
  expect(await readdir(other)).toEqual([])
})
