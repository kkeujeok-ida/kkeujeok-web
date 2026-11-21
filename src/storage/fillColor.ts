// The paint bucket's own color (spec/fill.md): a device setting apart from every pen.
export const FILL_COLOR_KEY = 'kkeujeok.fill.color'
const DEFAULT = '#000000'
type Store = Pick<Storage, 'getItem' | 'setItem'>

function browserStorage(): Store | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

export function createFillColor(storage: Store | undefined = browserStorage()) {
  let session: string | null = null
  return {
    /** `#rrggbb`, black when nothing valid is stored. */
    read(): string {
      if (session) return session
      try {
        const raw = storage?.getItem(FILL_COLOR_KEY)
        return raw && /^#[0-9a-fA-F]{6}$/.test(raw) ? raw.toLowerCase() : DEFAULT
      } catch {
        return DEFAULT
      }
    },
    write(hex: string): void {
      session = hex.toLowerCase()
      try {
        storage?.setItem(FILL_COLOR_KEY, session)
      } catch {
        // kept for this session only
      }
    },
  }
}

let shared: ReturnType<typeof createFillColor> | undefined
export const sharedFillColor = () => (shared ??= createFillColor())
