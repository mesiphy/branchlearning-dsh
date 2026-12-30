import type { Context } from '@deepseek-ai/cordis'
import type { ThemeSnapshot } from '@deepseek-ai/dsh-client-ui-theme/client'
import { useSyncExternalStore } from 'react'
import type { DisplayConfig } from '../shared/types.js'
import type { ClientConfig } from './panel.js'
import type { TreeStore } from './store.js'

export interface Appearance {
  scheme: 'light' | 'dark'
  revision: number
  mode: DisplayConfig['themeMode']
  saving: boolean
}

export function bindTheme(ctx: Context, store: TreeStore, ref: ClientConfig['themeMode']) {
  const apply = (snapshot: ThemeSnapshot) => store.setTheme({
    scheme: snapshot.active.colorScheme, revision: snapshot.revision,
  })
  const theme = ctx.get('theme')
  if (theme) apply(theme.getTheme())
  else ctx.inject?.(['theme'], scope => apply(scope.theme.getTheme()))
  ctx.on('theme/change', apply)

  const sync = () => store.restoreTheme(ref?.get() ?? 'host')
  if (ref) ctx.effect(() => ref.subscribe(sync), 'learnbranch: synced theme')
  ctx.on('connection/reset', sync)
  sync()
}

// Bridge actions can occur hundreds of times in a chat. Subscribe to the
// appearance snapshot only, so tree changes do not repaint every answer.
export function useThemeAttributes(store: TreeStore) {
  const { scheme, revision, mode } = useSyncExternalStore(store.subscribe, store.theme)
  return {
    'data-learnbranch-root': '',
    'data-lb-scheme': scheme,
    'data-lb-theme': mode,
    'data-lb-revision': revision,
  }
}
