// Puck dwell time (spec/settings.md puckDwell): seconds to stay on size or opacity before the edit state starts. Device setting.
export const PUCK_DWELL_KEY = 'kkeujeok.puckDwell'
export const PUCK_DWELL = { def: 0.5, min: 0.3, max: 1.5, step: 0.1 }
type Store = Pick<Storage, 'getItem' | 'setItem'>

/** A number is clamped into the range and rounded to 0.1; anything else reads as 0.5. */
export const normDwell = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(PUCK_DWELL.max, Math.max(PUCK_DWELL.min, v)) * 10) / 10 : PUCK_DWELL.def

const store = (): Store | undefined => {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

let session: number | undefined
export function getPuckDwell(s: Store | undefined = store()): number {
  if (session !== undefined) return session
  try {
    const raw = s?.getItem(PUCK_DWELL_KEY)
    return (session = normDwell(raw == null ? null : JSON.parse(raw)))
  } catch {
    return (session = PUCK_DWELL.def)
  }
}

export function setPuckDwell(v: number, s: Store | undefined = store()): void {
  session = normDwell(v)
  try {
    s?.setItem(PUCK_DWELL_KEY, JSON.stringify(session))
  } catch {
    // kept for this session only
  }
}
