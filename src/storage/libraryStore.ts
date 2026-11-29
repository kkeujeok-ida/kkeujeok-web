// The received items of this browser (spec/market.md "Library record"): the records and which of them Drive does not
// have yet. Kept in the note database, so it is cleared with the account's other local data (logout, account switch).
import { isLibraryRecord, type LibraryRecord } from '../model/marketRecord'
import { type Db, DEVICE_STORE, NoteSaveError, openNoteDb } from './noteDb'
import { deviceFromJson } from './syncDevice'

const KEY = 'library' // beside the sync record, key 'device'

// shortcut: pending records are not counted by the unsent warnings (logout, account switch); add them if received
// items get lost before an upload.
export type Library = { records: LibraryRecord[]; pending: string[] }
export type LibraryStore = ReturnType<typeof createLibraryStore>

function parse(raw: unknown): Library {
  const { records, pending } = (raw ?? {}) as { records?: unknown; pending?: unknown }
  return {
    records: Array.isArray(records) ? records.filter(isLibraryRecord) : [],
    pending: Array.isArray(pending) ? pending.filter((p): p is string => typeof p === 'string') : [],
  }
}

// shortcut: only this tab is told of a change; another tab sees it when its views mount again.
const listeners = new Set<() => void>()

export function createLibraryStore(ndb: Db) {
  /** Read-modify-write in one transaction; `fn` returns null for no change. With `sub`, throws unless the browser is that account's. */
  async function modify(fn: (l: Library) => Library | null, sub?: string): Promise<void> {
    try {
      await ndb.withDb(async (db) => {
        const tx = db.transaction([DEVICE_STORE], 'readwrite')
        tx.done.catch(() => {})
        const store = tx.objectStore(DEVICE_STORE)
        // 'device' is the sync record: a logout or account switch since the caller's check shows here.
        if (sub !== undefined && deviceFromJson(await store.get('device'))?.sub !== sub) throw new Error('another account')
        const next = fn(parse(await store.get(KEY)))
        if (next) await store.put(next, KEY)
        await tx.done
      })
    } catch (e) {
      throw new NoteSaveError('could not write the library', e)
    }
    listeners.forEach((f) => f())
  }
  return {
    /** Never throws; an unreadable store reads as empty. */
    async read(): Promise<Library> {
      try {
        return parse(await ndb.withDb((db) => db.get(DEVICE_STORE, KEY)))
      } catch {
        return parse(null)
      }
    },
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    /** Saves `record` of account `sub` (replacing one of the same product) as not yet uploaded. */
    add: (record: LibraryRecord, sub: string) =>
      modify(
        (l) => ({
          records: [...l.records.filter((r) => r.productId !== record.productId), record],
          pending: [...l.pending.filter((p) => p !== record.productId), record.productId],
        }),
        sub,
      ),
    /** Drive has this `version` of `productId` now. Nothing when it was cleared or received anew meanwhile. */
    uploaded: (productId: string, version: number) =>
      modify((l) =>
        l.pending.includes(productId) && l.records.some((r) => r.productId === productId && r.version === version)
          ? { records: l.records, pending: l.pending.filter((p) => p !== productId) }
          : null,
      ),
  }
}

let shared: LibraryStore | undefined
export const sharedLibrary = () => (shared ??= createLibraryStore(openNoteDb()))
