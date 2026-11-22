import { isNibId } from './toolIcons'

/** Pen slot icon facts (spec/pen-icon.md, rule `pen.icon`). */
export function penIcon(tool: string, color: string, _width: number, texture?: string) {
  // A nib icon (a 24 x 36 file); anything else gives `pen` (spec/pen-icon.md).
  const silhouette = isNibId(tool) ? tool : 'pen'
  const resolved = texture === 'none' || texture === 'pencil' ? texture : silhouette === 'pencil' ? 'pencil' : 'none'
  const grain = resolved === 'pencil' && (silhouette === 'pen' || silhouette === 'fountain' || silhouette === 'pencil')
  return { silhouette, bodyColor: color, grain }
}
