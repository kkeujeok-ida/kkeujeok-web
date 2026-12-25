// First-use tutorials (epic 84): a per-browser "seen" flag per screen (localStorage), not in the note and not synced.
export const TOURS = ['library', 'editor', 'market'] as const
export type Tour = (typeof TOURS)[number]
const key = (tour: Tour) => `kkeujeok.tour.${tour}`

export function tourSeen(tour: Tour, storage?: Pick<Storage, 'getItem'>): boolean {
  try {
    return (storage ?? globalThis.localStorage)?.getItem(key(tour)) === '1'
  } catch {
    return false
  }
}

export function markTour(tour: Tour, storage?: Pick<Storage, 'setItem'>): void {
  try {
    ;(storage ?? globalThis.localStorage)?.setItem(key(tour), '1')
  } catch {
    // blocked storage: the tutorial shows again next time
  }
}

export function resetTours(storage?: Pick<Storage, 'removeItem'>): void {
  try {
    for (const tour of TOURS) (storage ?? globalThis.localStorage)?.removeItem(key(tour))
  } catch {
    // blocked storage: nothing was recorded
  }
}
