// Where each note was last looked at (spec page-view "Last place"): a device setting (localStorage), not in the note and not synced.
/** A page and a point of it (page points). */
export type LastView = { pageId: string; x: number; y: number }

// shortcut: the key of a deleted note stays (about 100 bytes); clean up if it ever adds up.
export const lastViewKey = (noteId: string) => `kkeujeok.lastView.${noteId}`

/** Null for no or an invalid stored value, and when storage is blocked. */
export function readLastView(noteId: string): LastView | null {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(lastViewKey(noteId)) ?? 'null') as Partial<Record<keyof LastView, unknown>> | null
    if (typeof v?.pageId !== 'string' || !Number.isFinite(v.x) || !Number.isFinite(v.y)) return null
    return { pageId: v.pageId, x: v.x as number, y: v.y as number }
  } catch {
    return null
  }
}

export function writeLastView(noteId: string, v: LastView): void {
  try {
    globalThis.localStorage?.setItem(lastViewKey(noteId), JSON.stringify(v))
  } catch {
    // Blocked or full: the note opens where it did before.
  }
}
