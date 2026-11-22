// The built-in tool icon files (spec/tool-icon-svg.md), read once and checked on every load.
import { isNibIcon, parseToolIcon, type ToolIcon } from './toolIcon'

const files = import.meta.glob<string>('../../design_tokens/tool-icons/*.svg', { query: '?raw', import: 'default', eager: true })
const cache = new Map<string, ToolIcon | null>()

function load(id: string): ToolIcon | null {
  if (!cache.has(id)) {
    const text = files[`../../design_tokens/tool-icons/${id}.svg`]
    cache.set(id, text === undefined ? null : parseToolIcon(text))
  }
  return cache.get(id) ?? null
}

/** The icon with this id; an unknown or failing id gives `pen` (spec/pen-icon.md). */
export function toolIcon(id: string): ToolIcon {
  return load(id) ?? load('pen')!
}

/** Whether this id is a pen nib icon (a 24 x 36 file). */
export const isNibId = (id: string): boolean => load(id) !== null && isNibIcon(toolIcon(id))

export const hasToolIcon = (id: string): boolean => load(id) !== null

/** Every icon file id found in the folder, sorted (a new file shows up without a code change). */
export const toolIconIds = (): string[] =>
  Object.keys(files)
    .map((p) => p.slice(p.lastIndexOf('/') + 1, -4))
    .sort()
