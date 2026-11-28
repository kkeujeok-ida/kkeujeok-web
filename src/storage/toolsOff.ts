// The tools that are off (spec/tool-visibility.md): a device setting (localStorage), not synced, kept over logout.
import { readOffList, setToolOff } from '../model/toolVisibility'

export const TOOLS_OFF_KEY = 'kkeujeok.toolsOff'

function browserStorage(): Pick<Storage, 'getItem' | 'setItem'> | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

export function readToolsOff(storage = browserStorage()): string[] {
  try {
    return readOffList(JSON.parse(storage?.getItem(TOOLS_OFF_KEY) ?? 'null'))
  } catch {
    return [] // blocked storage or junk: every tool is on
  }
}

// The session value wins over the stored one, even when saving it failed.
let current = readToolsOff()
const listeners = new Set<() => void>()
const publish = (next: string[]) => {
  current = next
  listeners.forEach((fn) => fn())
}

export const getToolsOff = (): readonly string[] => current
export const subscribeToolsOff = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn))

export function setToolsOff(next: string[]): void {
  try {
    browserStorage()?.setItem(TOOLS_OFF_KEY, JSON.stringify(next))
  } catch {
    // kept for this session only
  }
  publish(next)
}

export const turnTool = (id: string, off: boolean): void => setToolsOff(setToolOff(current, id, off))

// Another tab changed it.
globalThis.addEventListener?.('storage', (e) => {
  const key = (e as StorageEvent).key
  if (key === TOOLS_OFF_KEY || key === null) publish(readToolsOff())
})
