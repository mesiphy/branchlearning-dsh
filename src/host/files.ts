import { randomUUID } from 'node:crypto'
import { constants, type BigIntStats } from 'node:fs'
import fs from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { LearnBranchError } from './error.js'

export function invalidPath(): never {
  throw new LearnBranchError('learnbranch/invalid-path', '路径无效或超出允许的目录范围。')
}

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === 'ENOENT'
}

function inside(root: string, target: string) {
  const path = relative(root, target)
  return path !== '' && path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path)
}

// Resolve even a not-yet-created path using its nearest existing ancestor.
async function canonical(path: string): Promise<string> {
  try { return await fs.realpath(path) } catch (error) {
    if (!missing(error) || dirname(path) === path) throw error
    return join(await canonical(dirname(path)), relative(dirname(path), path))
  }
}

// Agent creation ensures its cwd exists. Do not let that mkdir create Vault
// directories before a note has been explicitly confirmed.
export async function checkWorkspace(cwd: string, vaultPath: string) {
  if (!vaultPath.trim()) return
  const path = resolve(cwd)
  try {
    await fs.lstat(path)
  } catch (error) {
    if (!missing(error)) throw error
    const target = await canonical(path)
    const vault = await canonical(resolve(vaultPath))
    if (vault === target || inside(vault, target)) invalidPath()
  }
}

export async function checkSeparation(dataDir: string, vaultPath: string) {
  if (!vaultPath.trim()) return
  const data = await canonical(resolve(dataDir))
  const vault = await canonical(resolve(vaultPath))
  if (data === vault || inside(vault, data) || vault === join(data, 'trees') || inside(join(data, 'trees'), vault)) {
    invalidPath()
  }
}

export async function assertInsideRoot(rootDir: string, targetPath: string) {
  if (rootDir.includes('\0') || targetPath.includes('\0')) invalidPath()
  const root = resolve(rootDir)
  const target = resolve(targetPath)
  if (!inside(root, target) || relative(root, target).startsWith('..')) invalidPath()
  try {
    const rootInfo = await fs.lstat(root)
    if (!rootInfo.isDirectory()) invalidPath()
    const base = await fs.realpath(root)
    let current = root
    for (const part of relative(root, target).split(sep)) {
      current = join(current, part)
      const info = await fs.lstat(current)
      // Reject even dangling links, including a link in the final file position.
      if (info.isSymbolicLink() || (current !== target && !info.isDirectory())) invalidPath()
      if (!inside(base, await fs.realpath(current))) invalidPath()
    }
  } catch (error) {
    if (!missing(error)) throw error
  }
}

export async function hasFile(root: string, file: string) {
  await assertInsideRoot(root, file)
  try {
    if (!(await fs.lstat(file)).isFile()) invalidPath()
    return true
  } catch (error) {
    if (missing(error)) return false
    throw error
  }
}

export async function readBytes(root: string, file: string): Promise<Buffer | null> {
  if (!await hasFile(root, file)) return null
  try {
    // Do not follow a last-component link swapped in after the boundary check.
    await using handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW)
    return await handle.readFile()
  } catch (error) {
    if (missing(error)) return null
    if ((error as NodeJS.ErrnoException).code === 'ELOOP') invalidPath()
    throw error
  }
}

function same(a: Buffer | null, b: Buffer | null) {
  return a === null ? b === null : b !== null && a.equals(b)
}

function conflict(): never {
  throw new LearnBranchError('learnbranch/conflict', '文件在操作期间发生变化，请重新载入。')
}

const unsupportedLink = new Set(['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'EXDEV'])

function identity({ dev, ino, birthtimeNs }: BigIntStats) {
  return `${dev}:${ino}:${birthtimeNs}`
}

async function identityAt(file: string) {
  return identity(await fs.lstat(file, { bigint: true }))
}

async function publishNew(root: string, file: string, tmp: string, bytes: Buffer, staged: string) {
  try {
    await fs.link(tmp, file)
    return staged
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EEXIST') conflict()
    if (!code || !unsupportedLink.has(code)) throw error
  }

  // On volumes without hard links, exclusive creation still prevents clobbering
  // a concurrent writer. A failed create must never trigger fs.unlink(file).
  await assertInsideRoot(root, file)
  try {
    await fs.writeFile(file, bytes, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') conflict()
    throw error
  }
  return identityAt(file)
}

async function replace(root: string, file: string, bytes: Buffer | null, expected: Buffer | null, owner?: string) {
  await assertInsideRoot(root, file)
  const check = async () => {
    if (!same(await readBytes(root, file), expected)) conflict()
    // A different file can have identical bytes, especially an empty draft.
    if (owner && await identityAt(file) !== owner) conflict()
  }
  if (bytes === null) {
    await check()
    await fs.unlink(file)
    return
  }
  await fs.mkdir(dirname(file), { recursive: true })
  await assertInsideRoot(root, file)
  const tmp = join(dirname(file), '.tmp-' + randomUUID())
  const handle = await fs.open(tmp, 'wx', 0o600)
  let staged: string | undefined
  try {
    try {
      staged = identity(await handle.stat({ bigint: true }))
      await handle.writeFile(bytes)
    } finally {
      await handle.close()
    }
    if (await identityAt(tmp) !== staged) conflict()
    await check()
    if (expected === null) return await publishNew(root, file, tmp, bytes, staged)
    await fs.rename(tmp, file)
    return staged
  } finally {
    // A failed publish can coincide with replacement of the containing directory.
    try {
      if (staged && await identityAt(tmp) === staged) await fs.unlink(tmp)
    } catch { /* Best effort, including a staging file already renamed. */ }
  }
}

// A rename or link publishes complete bytes. The wx fallback reserves the name
// atomically but writes in place. Undo completed steps in reverse order, checking
// both content and file identity before touching a previously published file.
export class FileTransaction {
  private readonly undo: Array<() => Promise<void>> = []

  async change(root: string, file: string, content: string | Buffer | null, before?: Buffer | null) {
    const previous = before === undefined ? await readBytes(root, file) : before
    const next = content === null ? null : Buffer.from(content)
    if (same(previous, next)) return
    const owner = await replace(root, file, next, previous)
    this.undo.push(async () => { await replace(root, file, previous, next, owner) })
  }

  // Track only directories this operation created. rmdir will never remove
  // foreign contents, including a recovery copy left by a failed restore.
  async createDirectory(root: string, directory: string) {
    await assertInsideRoot(root, directory)
    let dir = root
    for (const part of relative(root, directory).split(sep)) {
      dir = join(dir, part)
      const path = dir
      await assertInsideRoot(root, path)
      try {
        await fs.mkdir(path, { mode: 0o700 })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        if (!(await fs.lstat(path)).isDirectory()) invalidPath()
        continue
      }
      const owner = await identityAt(path)
      this.undo.push(async () => {
        await assertInsideRoot(root, path)
        if (await identityAt(path) !== owner) conflict()
        try { await fs.rmdir(path) } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error
        }
      })
    }
  }

  async move(root: string, source: string, destination: string, bytes: Buffer) {
    const sourceOwner = await identityAt(source)
    const owner = await replace(root, destination, bytes, null)
    let removed = false
    this.undo.push(async () => {
      // Never consume the recovery copy if a concurrent writer blocks restoration.
      if (removed) await replace(root, source, bytes, null)
      await replace(root, destination, null, bytes, owner)
    })
    // Refuse to unlink the source if the recovery copy disappeared or changed.
    if (await identityAt(destination) !== owner || !same(await readBytes(root, destination), bytes)) conflict()
    await replace(root, source, null, bytes, sourceOwner)
    removed = true
  }

  static async run<T>(operation: (tx: FileTransaction) => Promise<T>) {
    const tx = new FileTransaction()
    try {
      return await operation(tx)
    } catch (error) {
      const failures: unknown[] = []
      for (const restore of tx.undo.reverse()) {
        try { await restore() } catch (failure) { failures.push(failure) }
      }
      if (failures.length && failures.every(f => f instanceof LearnBranchError && f.code === 'learnbranch/conflict')) {
        conflict()
      }
      if (failures.length) throw new AggregateError([error, ...failures], 'LearnBranch rollback incomplete', { cause: error })
      throw error
    }
  }
}
