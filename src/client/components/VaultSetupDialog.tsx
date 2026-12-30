import { useEffect, useRef, useState } from 'react'
import type { ResponseFor } from '../../shared/rpc-contract.js'
import type { WidgetProps } from '../locales.js'
import { messageOf } from '../store.js'
import { field, ModalForm } from './ModalForm.js'

export function VaultSetupDialog({ store, t }: WidgetProps) {
  const [path, setPath] = useState('')
  const [loading, setLoading] = useState(true)
  const [directory, setDirectory] = useState<ResponseFor<'fs/browseDirs'>>()
  const [error, setError] = useState('')
  const request = useRef<AbortController>(null)

  useEffect(() => {
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError('')
    void store.call('config/get', {}, controller.signal)
      .then(config => { if (!controller.signal.aborted) setPath(config.vaultPath) })
      .catch(reason => { if (!controller.signal.aborted) setError(messageOf(reason)) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => request.current?.abort()
  }, [store])

  async function browse(target: string) {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError('')
    try {
      const result = await store.call('fs/browseDirs', { path: target || undefined }, controller.signal)
      if (!controller.signal.aborted) setDirectory(result)
    } catch (reason) {
      if (!controller.signal.aborted) setError(messageOf(reason))
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  return <ModalForm store={store} t={t} heading={t('vault')} vault disabled={loading} submit={async fields => {
    const vaultPath = field(fields, 'vaultPath')
    if (!vaultPath || loading) throw new Error(t('vaultPath'))
    await store.call('config/update', { vaultPath })
    store.set({ modal: undefined })
  }}>
    <label>{t('vaultPath')}
      <input name="vaultPath" required value={path} disabled={loading} onChange={event => setPath(event.target.value)} />
    </label>
    <button type="button" className="lb-btn" disabled={loading} onClick={() => void browse(path.trim())}>{t('browse')}</button>
    {directory && <div className="lb-directory">
      <strong>{directory.currentPath}</strong>
      <div className="lb-row">
        <button type="button" className="lb-btn" disabled={loading || !directory.parentPath}
          onClick={() => void browse(directory.parentPath!)}>{t('parentDir')}</button>
        <button type="button" className="lb-btn" disabled={loading}
          onClick={() => setPath(directory.currentPath)}>{t('choose')}</button>
      </div>
      <div className="lb-directories">
        {directory.directories.map(dir => <button type="button" className="lb-btn" disabled={loading}
          key={dir.path} onClick={() => void browse(dir.path)}>▸ {dir.name}</button>)}
      </div>
    </div>}
    {error && <span role="alert" className="lb-error">{error}</span>}
    <small className="lb-muted">{t('vaultHelp')}</small>
  </ModalForm>
}
