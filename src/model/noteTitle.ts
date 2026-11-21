// Spec `note.title`.
export const MAX_TITLE_LENGTH = 100

// The exact trim set; U+0085 and U+200B are deliberately absent.
const WS = '\\t-\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff'
const TRIM = new RegExp(`^[${WS}]+|[${WS}]+$`, 'g')

/** Trims with the exact title trim set (folder names use it too). */
export const trimTitle = (s: string) => s.replace(TRIM, '')

/** The normalized title, or null when longer than 100 code points. */
export const NOTE_DEFAULT_NAME = '이름 없는 노트'
/** Spec `canvas.newName`: the default title base of a canvas. */
export const CANVAS_DEFAULT_NAME = '이름 없는 캔버스'

export function normalizeTitle(title: string, existingTitles: Iterable<string>, fallback: string = NOTE_DEFAULT_NAME): string | null {
  const t = trimTitle(title)
  if ([...t].length > MAX_TITLE_LENGTH) return null
  if (t) return t
  const taken = new Set(existingTitles)
  let n = 1
  while (taken.has(`${fallback} ${n}`)) n++
  return `${fallback} ${n}`
}
