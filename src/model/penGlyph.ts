import { hasToolIcon, toolIcon, toolWidthRange } from './toolIcons'

/** Pen slot icon facts (spec/pen-icon.md, rule `pen.icon`). */
export function penIcon(tool: string, color: string, width: number, texture?: string) {
  // A nib icon (a 20 x 36 file with a width range); anything else gives `pen` (spec/pen-icon.md).
  const silhouette = hasToolIcon(tool) && toolIcon(tool).widthMin !== null ? tool : 'pen'
  const [lo, hi] = toolWidthRange(silhouette)
  const w = Math.min(hi, Math.max(lo, width))
  const bandStep = 1 + Math.min(4, Math.floor(((w - lo) * 5) / (hi - lo)))
  const resolved = texture === 'none' || texture === 'pencil' ? texture : silhouette === 'pencil' ? 'pencil' : 'none'
  const grain = resolved === 'pencil' && (silhouette === 'pen' || silhouette === 'fountain' || silhouette === 'pencil')
  return { silhouette, bodyColor: color, bandStep, grain }
}
