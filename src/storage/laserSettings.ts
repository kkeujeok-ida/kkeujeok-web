// Laser pointer settings (spec/laser.md): a device setting (localStorage), not in the note and not synced.
export const LASER_KEY = 'kkeujeok.laser'
export type LaserMode = 'tracker' | 'pointer'
/** Glow colors; the core is always white. */
export const LASER_COLORS = { red: '#ff3b30', green: '#34c759', blue: '#0a84ff', yellow: '#ffd60a' } as const
export type LaserColor = keyof typeof LASER_COLORS
export type LaserSettings = { mode: LaserMode; color: LaserColor }
type Store = Pick<Storage, 'getItem' | 'setItem'>

function browserStorage(): Store | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

// Each unknown value falls back on its own: tracker, red.
function parse(raw: string | null | undefined): LaserSettings {
  const v = (raw == null ? null : JSON.parse(raw)) as Record<string, unknown> | null
  return {
    mode: v?.mode === 'pointer' ? 'pointer' : 'tracker',
    color: typeof v?.color === 'string' && Object.hasOwn(LASER_COLORS, v.color) ? (v.color as LaserColor) : 'red',
  }
}

export function createLaserSettings(storage: Store | undefined = browserStorage()) {
  // What this session wrote wins over the stored value, even when saving it failed.
  let session: LaserSettings | null = null
  const read = (): LaserSettings => {
    if (session) return { ...session }
    try {
      return parse(storage?.getItem(LASER_KEY))
    } catch {
      return parse(null)
    }
  }
  return {
    read,
    write(patch: Partial<LaserSettings>): LaserSettings {
      session = { ...read(), ...patch }
      try {
        storage?.setItem(LASER_KEY, JSON.stringify(session))
      } catch {
        // kept for this session only
      }
      return { ...session }
    },
  }
}

let shared: ReturnType<typeof createLaserSettings> | undefined
export const sharedLaserSettings = () => (shared ??= createLaserSettings())
