import type { TitleSource } from '../../shared/types.js'

// Keep animation local to these elements, without a global @keyframes name.
function glow(element: HTMLElement | null) {
  if (!element?.animate) return
  const motion = element.ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)')
  let animation: Animation | undefined
  const update = () => {
    animation?.cancel()
    if (motion?.matches) return
    animation = element.animate([{ textShadow: 'none' }, { textShadow: '0 0 9px var(--lb-accent)' }], {
      duration: 1350, direction: 'alternate', iterations: Infinity, easing: 'ease-in-out',
    })
  }
  update()
  motion?.addEventListener('change', update)
  return () => {
    motion?.removeEventListener('change', update)
    animation?.cancel()
  }
}

export function titleState(source?: TitleSource) {
  return source === 'auto-pending' ? { 'data-title-pending': 'true', ref: glow } : {}
}
