import type { SyncedConfigRef } from '@deepseek-ai/dsh-client-config/types'
import type { SidebarPanelIconOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ResponseFor } from '../shared/rpc-contract.js'
import { defaults, type DisplayConfig } from '../shared/types.js'
import type { RpcClient } from './rpc-client.js'

export type ClientConfig = {
  readonly [K in keyof DisplayConfig]?: SyncedConfigRef<DisplayConfig[K] | undefined>
}

export function LearnBranchPanelIcon({ size, active }: SidebarPanelIconOwnerProps) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth={active ? 2 : 1.6} strokeLinecap="round">
      <path d="M12 7v3l-5 6m5-6 5 6" />
      <circle cx="12" cy="4.5" r="2.5" />
      <circle cx="6" cy="18.5" r="2.5" />
      <circle cx="18" cy="18.5" r="2.5" />
    </svg>
  )
}

type PanelProps = PropsLocale<'learnbranch'> & { call: RpcClient; config: ClientConfig; mode: DisplayConfig['themeMode'] }
type Probe =
  | { state: 'ready' | 'testing' }
  | { state: 'error'; message: string }
  | { state: 'connected'; health: ResponseFor<'health/ping'>; settings: ResponseFor<'config/get'> }

const noSubscription = () => () => {}
export function useSetting<K extends keyof DisplayConfig>(config: ClientConfig, key: K) {
  const ref = config[key]
  return useSyncExternalStore(ref?.subscribe ?? noSubscription, () => ref?.get() ?? defaults[key])
}

export function ConnectionDetails({ t, call, config, mode }: PanelProps) {
  const [probe, setProbe] = useState<Probe>({ state: 'ready' })
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])

  const synced = {
    maxNodesPerTree: useSetting(config, 'maxNodesPerTree'),
    autoTitle: useSetting(config, 'autoTitle'),
    defaultAutoCanvas: useSetting(config, 'defaultAutoCanvas'),
    themeMode: mode,
  }
  const settings = probe.state === 'connected' ? probe.settings : synced

  async function testConnection() {
    const controller = new AbortController()
    pending.current = controller
    setProbe({ state: 'testing' })
    try {
      const [health, settings] = await Promise.all([
        call('health/ping', {}, controller.signal),
        call('config/get', {}, controller.signal),
      ])
      if (!controller.signal.aborted) setProbe({ state: 'connected', health, settings })
    } catch (error) {
      if (!controller.signal.aborted) {
        setProbe({ state: 'error', message: error instanceof Error ? error.message : String(error) })
      }
    }
  }

  return (
    <details className="lb-details">
      <summary>{t('settings')}</summary>
      <div className="lb-panel">
        <h1><LearnBranchPanelIcon size={28} active />{t('title')}</h1>
        <p>{t('ready')}</p>
        <dl>
          <dt>{t('limit')}</dt><dd>{settings.maxNodesPerTree}</dd>
          <dt>{t('autoTitle')}</dt><dd>{t(settings.autoTitle ? 'enabled' : 'disabled')}</dd>
          <dt>{t('autoCanvas')}</dt><dd>{t(settings.defaultAutoCanvas ? 'enabled' : 'disabled')}</dd>
          <dt>{t('theme')}</dt><dd>{t(mode)}</dd>
        </dl>
        <button type="button" disabled={probe.state === 'testing'} onClick={testConnection}>
          {t(probe.state === 'testing' ? 'testing' : 'test')}
        </button>
        <div role="status" data-state={probe.state}>
          {probe.state === 'connected' && `${t('connected')} · v${probe.health.version} · ${probe.health.status}`}
          {probe.state === 'error' && `${t('error')} · ${probe.message}`}
        </div>
      </div>
    </details>
  )
}
