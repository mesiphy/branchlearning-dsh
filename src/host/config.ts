import type { Volatile } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { defaults, ThemeMode, type DisplayConfig, type LearnBranchConfig } from '../shared/types.js'

export type HostConfig = Omit<LearnBranchConfig, keyof DisplayConfig> & {
  [K in keyof DisplayConfig]: Volatile<DisplayConfig[K]>
}

export const Config: Schema<Partial<LearnBranchConfig>, HostConfig> = Schema.object({
  vaultPath: Schema.string().pattern(/^[^\0]*$/).default(defaults.vaultPath),
  dataDir: Schema.string().pattern(/^[^\0]*$/).default(defaults.dataDir),
  maxNodesPerTree: Schema.natural().min(1).max(Number.MAX_SAFE_INTEGER)
    .default(defaults.maxNodesPerTree).volatile(),
  autoTitle: Schema.boolean().default(defaults.autoTitle).volatile(),
  defaultAutoCanvas: Schema.boolean().default(defaults.defaultAutoCanvas).volatile(),
  themeMode: Schema.union(ThemeMode.options).default(defaults.themeMode).volatile(),
})

// Cordis owns these read-only references. Persisted overrides take precedence.
export function readConfig(config: HostConfig, overrides: Partial<LearnBranchConfig>): LearnBranchConfig {
  return {
    vaultPath: config.vaultPath,
    dataDir: config.dataDir,
    maxNodesPerTree: config.maxNodesPerTree.get(),
    autoTitle: config.autoTitle.get(),
    defaultAutoCanvas: config.defaultAutoCanvas.get(),
    themeMode: config.themeMode.get(),
    ...overrides,
  }
}
