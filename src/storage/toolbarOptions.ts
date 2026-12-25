// The toolbar's style and tool area (spec/toolbar-split.md toolbar.options): a device setting (localStorage), not synced.
export const TOOLBAR_OPTIONS_KEY = 'kkeujeok.toolbarOptions'

export type ToolbarStyle = 'slots' | 'split'
export type ToolArea = 'inline' | 'popup'
export type ToolbarOptions = { style: ToolbarStyle; toolArea: Record<ToolbarStyle, ToolArea> }

type Store = Pick<Storage, 'getItem' | 'setItem'>

function browserStorage(): Store | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

const field = (v: unknown, key: string): unknown => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[key] : undefined)
const area = (v: unknown, fallback: ToolArea): ToolArea => (v === 'inline' || v === 'popup' ? v : fallback)

/** A wrong or missing field gets its own default only. */
export function toolbarOptions({ stored }: { stored?: unknown }): ToolbarOptions {
  const style = field(stored, 'style')
  const toolArea = field(stored, 'toolArea')
  return {
    style: style === 'split' ? 'split' : 'slots',
    toolArea: { slots: area(field(toolArea, 'slots'), 'inline'), split: area(field(toolArea, 'split'), 'popup') },
  }
}

export type ToolbarOptionsStore = ReturnType<typeof createToolbarOptions>

export function createToolbarOptions(storage: Store | undefined = browserStorage()) {
  // What this session wrote wins over the stored value, even when saving it failed.
  let session: ToolbarOptions | null = null
  return {
    read(): ToolbarOptions {
      if (session) return session
      try {
        const raw = storage?.getItem(TOOLBAR_OPTIONS_KEY)
        return toolbarOptions(raw == null ? {} : { stored: JSON.parse(raw) })
      } catch {
        return toolbarOptions({})
      }
    },
    write(next: ToolbarOptions): ToolbarOptions {
      session = toolbarOptions({ stored: next })
      try {
        storage?.setItem(TOOLBAR_OPTIONS_KEY, JSON.stringify(session))
      } catch {
        // kept for this session only
      }
      return session
    },
  }
}

let shared: ToolbarOptionsStore | undefined
export const sharedToolbarOptions = () => (shared ??= createToolbarOptions())
