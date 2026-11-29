// The user and received icons of this browser, read once for every place that draws a tool (spec/usericon.md).
import { useSyncExternalStore } from 'react'
import type { ToolIcon } from '../../model/toolIcon'
import { toolIcon } from '../../model/toolIcons'
import { fitsViewBox, iconCatalog, type Assignments, type CatalogIcon } from '../../model/userIcon'
import { sharedLibrary } from '../../storage/libraryStore'
import { sharedUserIcons } from '../../storage/userIconStore'

export type IconState = { catalog: CatalogIcon[]; tools: Assignments }

const EMPTY: IconState = { catalog: [], tools: {} }
let state = EMPTY
let stop: (() => void) | null = null
let turn = 0
const listeners = new Set<() => void>()

async function load() {
  const mine = ++turn
  const [icons, library] = await Promise.all([sharedUserIcons().read(), sharedLibrary().read()])
  const catalog = await iconCatalog(icons.icons, library.records)
  if (mine !== turn) return
  // An empty answer keeps the same object: no repaint for a browser without icons.
  state = catalog.length || Object.keys(icons.tools).length ? { catalog, tools: icons.tools } : EMPTY
  listeners.forEach((f) => f())
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  if (!stop) {
    try {
      const read = () => void load().catch(() => {})
      const offs = [sharedUserIcons().subscribe(read), sharedLibrary().subscribe(read)]
      stop = () => offs.forEach((f) => f())
      read()
    } catch {
      stop = () => {} // no IndexedDB here: built-in icons
    }
  }
  return () => {
    listeners.delete(fn)
    // Nothing draws any more (the sign-in screen after a logout): forget the account's icons.
    if (!listeners.size) {
      stop?.()
      stop = null
      turn++
      state = EMPTY
    }
  }
}

const get = () => state
export const useIconState = () => useSyncExternalStore(subscribe, get, get)

/** The icon assigned to a tool id; undefined draws the built-in one. */
export function useAssignedIcon(id: string): ToolIcon | undefined {
  const { catalog, tools } = useIconState()
  const hash = Object.hasOwn(tools, id) ? tools[id]!.icon : null
  const found = hash ? catalog.find((c) => c.sha256 === hash) : undefined
  return found && fitsViewBox(found.icon, toolIcon(id).viewBox) ? found.icon : undefined
}
