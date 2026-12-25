// The split toolbar's state (spec/toolbar-split.md): a device setting (localStorage), kept apart from the pen slots.
import type { Pen } from '../model/pen'
import { splitRead, syncWidth, type SplitColors, type SplitState } from '../model/penSplit'
import { sharedPenPalette } from './penPalette'
import type { PenSlotsStore } from './penSlots'

export const SPLIT_PENS_KEY = 'kkeujeok.splitPens'
type Store = Pick<Storage, 'getItem' | 'setItem'>

function browserStorage(): Store | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

const devicePalette = (): SplitColors => ({ pen: sharedPenPalette().read('pen'), highlighter: sharedPenPalette().read('highlighter') })

export function createSplitPens(storage: Store | undefined = browserStorage(), palette: () => SplitColors = devicePalette) {
  // What this session wrote wins over the stored value, even when saving it failed.
  let session: SplitState | null = null
  const read = (): SplitState => {
    if (session) return structuredClone(session)
    try {
      const raw = storage?.getItem(SPLIT_PENS_KEY)
      return splitRead({ ...(raw != null && { stored: JSON.parse(raw) }), palette: palette() })
    } catch {
      return splitRead({ palette: palette() })
    }
  }
  const write = (state: SplitState): void => {
    session = structuredClone(state)
    try {
      storage?.setItem(SPLIT_PENS_KEY, JSON.stringify(state))
    } catch {
      // kept for this session only
    }
  }
  /** The pens as a slot list, so every "current pen" path of the editor works on them too. */
  const slots: PenSlotsStore = {
    read: () => read().pens,
    write: (pens: readonly Pen[]) => write({ ...read(), pens: pens.map(syncWidth) }),
  }
  return { read, write, slots }
}

export type SplitPensStore = ReturnType<typeof createSplitPens>

let shared: SplitPensStore | undefined
export const sharedSplitPens = () => (shared ??= createSplitPens())
