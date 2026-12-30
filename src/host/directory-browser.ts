import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { invalidPath } from './files.js'

export async function browseDirectories(targetPath = homedir()) {
  if (targetPath.includes('\0') || !targetPath.trim()) invalidPath()
  const currentPath = resolve(targetPath)
  const parent = dirname(currentPath)
  try {
    if (!(await stat(currentPath)).isDirectory()) invalidPath()
    const directories = (await readdir(currentPath, { withFileTypes: true }))
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
      .map(({ name }) => ({ name, path: join(currentPath, name) }))
      .sort((a, b) => a.name.localeCompare(b.name))
    return { currentPath, parentPath: parent === currentPath ? null : parent, directories }
  } catch {
    return invalidPath()
  }
}
