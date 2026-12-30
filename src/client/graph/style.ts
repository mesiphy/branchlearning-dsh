import type { StylesheetJson } from 'cytoscape'
import type { LearningNode } from '../../shared/types.js'
import { NODE_HEIGHT, NODE_WIDTH, type Orientation } from './layout.js'

const symbols = { confirmed: '✓', outdated: '●', draft_ready: '◈', exploring: '•' }

export function cardLabel(node: LearningNode) {
  const prefix = node.parentId === null ? '◆' : symbols[node.reviewStatus]
  return prefix + ' ' + node.shortTitle.replace(/\s+/g, ' ')
}

export function graphStyle(container: HTMLElement, dark: boolean, orientation: Orientation): StylesheetJson {
  const css = container.ownerDocument.defaultView!.getComputedStyle(container)
  const token = (name: string, light: string, night: string) => {
    const value = css.getPropertyValue('--lb-' + name).trim()
    // Cytoscape rejects CSS alpha hex and modern color functions from the host.
    return /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{6})|rgba?\([\d.,%\s]+\))$/i.test(value) ? value : dark ? night : light
  }
  const accent = token('accent', '#315fcc', '#a2beff')
  const amber = token('amber', '#b6711c', '#e3b16a')
  const warning = token('warning-bg', '#fff0c7', '#493719')
  const edge = token('edge', '#a3afc0', '#7f8fa5')
  const vertical = orientation === 'vertical'
  // 3.35.1 accepts integer hundreds, but rejects 650 and resets it to normal.
  const emphasis = 700
  return [
    { selector: 'node', style: {
      shape: 'round-rectangle', 'corner-radius': '9px', width: NODE_WIDTH, height: NODE_HEIGHT,
      'background-color': token('bg', '#fff', '#191d24'),
      // Percentage endpoints use outerWidth/Height. Keep those fixed on selection.
      'border-position': 'inside', 'border-width': 1, 'border-color': token('line', '#dfe4e9', '#424c5e'),
      label: 'data(label)', 'text-valign': 'center', 'text-halign': 'center',
      'text-wrap': 'ellipsis', 'text-max-width': '126px',
      'font-size': 12, 'font-weight': 500, color: token('ink', '#262b36', '#f3f5fa'),
    } },
    { selector: 'node.dim', style: { opacity: 0.72 } },
    { selector: 'node.review-confirmed, node.understood', style: {
      'border-color': token('success', '#258760', '#60cd9e'),
    } },
    { selector: 'node.uncertain', style: { 'border-color': amber } },
    { selector: 'node.review-outdated', style: { 'background-color': warning, 'border-color': amber } },
    { selector: 'node.title-pending', style: { 'border-style': 'dashed' } },
    { selector: 'node.path', style: { opacity: 1, 'border-color': accent, 'border-width': 1.5, 'font-weight': 600 } },
    { selector: 'node.current', style: {
      opacity: 1, 'background-color': token('card-current', '#e9eff8', '#303f59'),
      'border-color': accent, 'border-width': 2, color: accent, 'font-weight': emphasis,
      'underlay-color': accent, 'underlay-shape': 'round-rectangle',
      // @ts-expect-error 3.35.1 supports this radius but omits it from Css.Node.
      'underlay-corner-radius': 12, 'underlay-padding': 5, 'underlay-opacity': 0.18,
    } },
    { selector: 'node.match', style: {
      opacity: 1, 'background-color': warning, 'border-color': amber, 'border-width': 2, 'font-weight': emphasis,
    } },
    { selector: 'edge', style: {
      'curve-style': 'unbundled-bezier',
      // @ts-expect-error 3.35.1 implements endpoints but its Css.Edge union omits it.
      'edge-distances': 'endpoints',
      'source-endpoint': vertical ? '0% 50%' : '50% 0%', 'target-endpoint': vertical ? '0% -50%' : '-50% 0%',
      'control-point-weights': 'data(cpw)', 'control-point-distances': 'data(cpd)',
      'target-arrow-shape': 'triangle', 'arrow-scale': 0.65, 'line-cap': 'round',
      width: 1.35, opacity: 0.72, 'line-color': edge, 'target-arrow-color': edge,
    } },
    { selector: 'edge.path', style: { width: 2.2, opacity: 1, 'line-color': accent, 'target-arrow-color': accent } },
  ]
}
