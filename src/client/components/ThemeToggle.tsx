import type { WidgetProps } from '../locales.js'
import { useView } from '../store.js'

export function ThemeToggle({ store, t }: WidgetProps) {
  const { mode, saving } = useView(store).theme
  return <button type="button" className="lb-btn lb-theme" aria-label={t('toggleTheme')}
    title={t('toggleTheme')} aria-pressed={mode === 'watercolor'} aria-disabled={saving}
    onClick={() => void store.toggleTheme()}>
    <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M10 2C9 5 4 8 4 12a6 6 0 0 0 12 0c0-4-5-7-6-10Z" />
      <path d="M7 12a3 3 0 0 0 3 3" strokeLinecap="round" />
    </svg>
    <span>{t(mode)}</span>
  </button>
}
