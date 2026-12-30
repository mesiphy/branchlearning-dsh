import fs, { readFile, readdir, rename, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FileTransaction } from '../src/host/files.js'
import { notes } from './note-fixture.js'
import { temporary } from './fixtures.js'

beforeEach(() => {
  vi.spyOn(fs, 'link')
  vi.spyOn(fs, 'writeFile')
})
afterEach(() => {
  vi.restoreAllMocks()
})

const failure = (code: string) => Object.assign(new Error(code), { code })
const conflict = { code: 'learnbranch/conflict', message: '文件在操作期间发生变化，请重新载入。' }

it.each(['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'EXDEV'])('publishes exclusively without hard links on %s', async code => {
  const dir = await temporary()
  const file = join(dir, 'note.md')
  vi.mocked(fs.link).mockRejectedValueOnce(failure(code))
  await FileTransaction.run(tx => tx.change(dir, file, 'First'))
  expect(fs.writeFile).toHaveBeenCalledWith(file, Buffer.from('First'), { flag: 'wx', mode: 0o600 })
  expect(await readFile(file, 'utf8')).toBe('First')
  expect(await readdir(dir)).toEqual(['note.md'])
})

it.each(['EEXIST', 'EOPNOTSUPP', 'EXDEV'])('preserves the concurrent winner after link reports %s', async code => {
  const dir = await temporary()
  const file = join(dir, 'note.md')
  await expect(FileTransaction.run(async tx => {
    await tx.change(dir, join(dir, 'other.md'), 'rollback')
    vi.mocked(fs.link).mockImplementationOnce(async () => {
      // Another process creates the target after the preflight check.
      await fs.writeFile(file, 'Winner', { flag: 'wx' })
      throw failure(code)
    })
    await tx.change(dir, file, 'Loser')
  })).rejects.toMatchObject(conflict)
  expect(await readFile(file, 'utf8')).toBe('Winner')
  expect(await readdir(dir)).toEqual(['note.md'])
  expect(fs.writeFile).toHaveBeenCalledTimes(code === 'EEXIST' ? 1 : 2)
})

it('rechecks links before falling back and never retries unrelated write errors', async () => {
  const dir = await temporary()
  const target = join(dir, 'note.md')
  const outside = join(await temporary(), 'outside.md')
  await fs.writeFile(outside, 'untouched')
  vi.mocked(fs.link).mockImplementationOnce(async () => {
    await symlink(outside, target)
    throw failure('EPERM')
  })
  await expect(FileTransaction.run(tx => tx.change(dir, target, 'New')))
    .rejects.toMatchObject({ code: 'learnbranch/invalid-path' })
  expect(await readFile(outside, 'utf8')).toBe('untouched')
  vi.mocked(fs.link).mockRejectedValueOnce(failure('EIO'))
  await expect(FileTransaction.run(tx => tx.change(dir, join(dir, 'new'), 'New')))
    .rejects.toMatchObject({ code: 'EIO' })
  expect(fs.writeFile).toHaveBeenCalledOnce()
})

it.each(['create', 'replace', 'remove'])('rollback leaves a new same-name file intact after %s', async operation => {
  const dir = await temporary()
  const file = join(dir, 'note.md')
  if (operation !== 'create') await fs.writeFile(file, 'Original')
  if (operation === 'create') vi.mocked(fs.link).mockRejectedValueOnce(failure('EXDEV'))
  await expect(FileTransaction.run(async tx => {
    await tx.change(dir, file, operation === 'remove' ? null : 'Same bytes')
    if (operation !== 'remove') await rename(file, join(dir, 'previous'))
    await fs.writeFile(file, 'Same bytes', { flag: 'wx' })
    throw new Error('later operation failed')
  })).rejects.toMatchObject(conflict)
  expect(await readFile(file, 'utf8')).toBe('Same bytes')
})

it('publishes drafts, notes, the index and cache through the packaged Host without link support', async () => {
  const { call, ids, vault, dataDir } = await notes()
  vi.mocked(fs.link).mockRejectedValue(failure('EOPNOTSUPP'))
  const request = { ...ids, markdown: 'Review on a volume without hard links' }
  await call('note/saveDraft', request)
  expect(await readdir(vault)).toEqual([])
  const { relativePath } = await call('note/confirm', request)
  expect(fs.link).toHaveBeenCalledTimes(5) // draft, note, index, automatic Canvas and cache
  expect(await readFile(join(vault, 'Study', relativePath), 'utf8')).toContain(request.markdown)
  expect(await readFile(join(vault, 'Study/index.md'), 'utf8')).toContain('[[nodes/')
  expect(await readFile(join(dataDir, 'trees', ids.treeId, 'confirmed', ids.nodeId + '.md'), 'utf8')).toBe(request.markdown)
})

it('preserves the concurrent winner and returns a wire conflict when an index races a fallback write', async () => {
  const { rpc, call, ids, vault } = await notes()
  const file = join(vault, 'Study/index.md')
  vi.mocked(fs.link).mockRejectedValueOnce(failure('EPERM')).mockImplementationOnce(async () => {
    await fs.writeFile(file, 'Concurrent index', { flag: 'wx' })
    throw failure('EXDEV')
  })
  expect(await rpc.call('/learnbranch', 'note/confirm', { ...ids, markdown: 'New' })).toMatchObject({
    ok: false, error: conflict,
  })
  expect(await readFile(file, 'utf8')).toBe('Concurrent index')
  expect(await readdir(join(vault, 'Study/nodes'))).toEqual([])
  expect((await call('note/getDraft', ids)).confirmedNote).toBeUndefined()
})

it('only degrades passive reads when an existing Vault file returns EACCES', async () => {
  const { ids, call, branch, agents, vault } = await notes()
  const input = { ...ids, markdown: 'Cached note' }
  const { relativePath } = await call('note/confirm', input)
  const target = join(vault, 'Study', relativePath)
  const original = await readFile(target)
  const open = fs.open
  vi.spyOn(fs, 'open').mockImplementation(async (file, ...args) => {
    if (file === target) throw failure('EACCES')
    return open(file, ...args)
  })
  expect(await call('note/getDraft', ids)).toMatchObject({
    source: 'confirmed', markdown: input.markdown, externalModified: false,
  })
  await branch()
  expect(agents.inject).toHaveBeenCalledOnce()
  await expect(call('note/confirm', { ...ids, markdown: 'Blocked', conflictResolution: 'overwrite' }))
    .rejects.toThrow('learnbranch/internal')
  expect(await readFile(target)).toEqual(original)
})
