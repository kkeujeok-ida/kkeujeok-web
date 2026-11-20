// Nib icon shapes (spec/tool-icons.md): absolute M L H V Z only, in a 20 x 36 box.
const D: Record<string, string> = {
  pen: 'M3 0V22.3L10 36L17 22.3V0M3 22.3H17',
  highlighter: 'M3 0V36L17 28V0M3 22.3H17',
  fountain: 'M3 0V18L10 36L17 18V0M3 18H17M10 18V26',
  pencil: 'M3 0V28L10 36L17 28V0ZM3 6H17M3 28H17',
  tape: 'M3 8H17V28H3ZM7 14H13M7 22H13',
  // spec/tool-icons.md#brush-nibs
  airbrush: 'M5 0V12L8 18H12L15 12V0M3 22H17M6 26H14M9 30H11',
  marker: 'M3 0V30H17V0M3 22H17M3 30L6 36H14L17 30',
  paintbrush: 'M5 0V16L10 36L15 16V0M5 16H15',
  watercolor: 'M5 0V14L3 24L10 36L17 24L15 14V0M5 14H15',
  crayon: 'M4 0V28L7 36H13L16 28V0M4 22H16M4 28H16',
  charcoal: 'M5 0V20L3 30L7 36L12 33L17 36V0M5 20H17',
  spray: 'M6 0V10H14V0M4 10H16V22H4ZM8 28H9M11 30H12M10 34H11M7 33H8M13 26H14',
}
export const penGlyphD = (tool: string): string => D[tool] ?? D.pen!

const RANGE: Record<string, [number, number]> = { pen: [0.5, 10], highlighter: [4, 30], fountain: [0.5, 8], pencil: [0.5, 6], tape: [8, 30], airbrush: [4, 60], marker: [2, 40], paintbrush: [1, 40], watercolor: [4, 60], crayon: [2, 30], charcoal: [2, 40], spray: [6, 80] }
export const GRAIN_DOTS: readonly (readonly [number, number])[] = [[6, 20], [10, 21], [14, 20], [8, 25], [12, 25]]

/** Pen slot icon facts (spec/pen-icon.md, rule `pen.icon`). */
export function penIcon(tool: string, color: string, width: number, texture?: string) {
  const silhouette = tool in D ? tool : 'pen'
  const [lo, hi] = RANGE[silhouette]!
  const w = Math.min(hi, Math.max(lo, width))
  const bandStep = 1 + Math.min(4, Math.floor(((w - lo) * 5) / (hi - lo)))
  const resolved = texture === 'none' || texture === 'pencil' ? texture : silhouette === 'pencil' ? 'pencil' : 'none'
  const grain = resolved === 'pencil' && (silhouette === 'pen' || silhouette === 'fountain' || silhouette === 'pencil')
  return { silhouette, bodyColor: color, bandStep, grain }
}
