// The received items of this browser (spec/market.md "Library record"): the records, which of them Drive does not
// have yet and which removals Drive does not know yet. Kept in the note database, so it is cleared with the account's other local data (logout, account switch).
import { isLibraryRecord, type LibraryRecord } from '../model/marketRecord'
import { type Db, DEVICE_STORE, NoteSaveError, openNoteDb } from './noteDb'
import { deviceFromJson } from './syncDevice'

const KEY = 'library' // beside the sync record, key 'device'

// shortcut: pending records are not counted by the unsent warnings (logout, account switch); add them if received
// items get lost before an upload.
/** `updates`: the pending ids whose record Drive already had; absent when there are none. */
export type Library = { records: LibraryRecord[]; pending: string[]; removed: string[]; updates?: string[] }
export type LibraryStore = ReturnType<typeof createLibraryStore>

function parse(raw: unknown): Library {
  const { records, pending, removed, updates } = (raw ?? {}) as { records?: unknown; pending?: unknown; removed?: unknown; updates?: unknown }
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((p): p is string => typeof p === 'string') : [])
  return {
    records: Array.isArray(records) ? records.filter(isLibraryRecord) : [],
    pending: ids(pending),
    removed: ids(removed),
    ...(ids(updates).length && { updates: ids(updates) }),
  }
}

const without = (ids: string[] | undefined, id: string) => (ids ?? []).filter((p) => p !== id)

// shortcut: only this tab is told of a change; another tab sees it when its views mount again.
const listeners = new Set<() => void>()

export function createLibraryStore(ndb: Db) {
  /** Read-modify-write in one transaction; `fn` returns null for no change (resolves false). Throws unless the browser is account `sub`'s. */
  async function modify(sub: string, fn: (l: Library) => Library | null): Promise<boolean> {
    let changed = false
    try {
      await ndb.withDb(async (db) => {
        const tx = db.transaction([DEVICE_STORE], 'readwrite')
        tx.done.catch(() => {})
        const store = tx.objectStore(DEVICE_STORE)
        // 'device' is the sync record: a logout or account switch since the caller's check shows here.
        if (deviceFromJson(await store.get('device'))?.sub !== sub) throw new Error('another account')
        const next = fn(parse(await store.get(KEY)))
        if (next) await store.put(next, KEY)
        changed = next !== null
        await tx.done
      })
    } catch (e) {
      throw new NoteSaveError('could not write the library', e)
    }
    if (changed) listeners.forEach((f) => f())
    return changed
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
      modify(sub, (l) => ({
        records: [...l.records.filter((r) => r.productId !== record.productId), record],
        pending: [...l.pending.filter((p) => p !== record.productId), record.productId],
        removed: l.removed.filter((p) => p !== record.productId),
        updates: without(l.updates, record.productId),
      })),
    /** Like `add`, but only while the product is still here: a removal wins over an update (resolves false). */
    update: (record: LibraryRecord, sub: string) =>
      modify(sub, (l) =>
        l.records.some((r) => r.productId === record.productId)
          ? {
              ...l,
              records: l.records.map((r) => (r.productId === record.productId ? record : r)),
              pending: [...without(l.pending, record.productId), record.productId],
              // A record never uploaded stays a first upload.
              updates: l.pending.includes(record.productId) ? (l.updates ?? []) : [...without(l.updates, record.productId), record.productId],
            }
          : null,
      ),
    /** An update found no file on Drive: removed on another device. */
    dropped: (productId: string, sub: string) =>
      modify(sub, (l) =>
        l.updates?.includes(productId)
          ? { ...l, records: l.records.filter((r) => r.productId !== productId), pending: without(l.pending, productId), updates: without(l.updates, productId) }
          : null,
      ),
    /** Drops the record at once and queues its removal from Drive. */
    remove: (productId: string, sub: string) =>
      modify(sub, (l) => ({
        records: l.records.filter((r) => r.productId !== productId),
        pending: l.pending.filter((p) => p !== productId),
        removed: [...l.removed.filter((p) => p !== productId), productId],
        updates: without(l.updates, productId),
      })),
    /** Drive has no file of `productId` any more. */
    removalDone: (productId: string, sub: string) =>
      modify(sub, (l) => (l.removed.includes(productId) ? { ...l, removed: l.removed.filter((p) => p !== productId) } : null)),
    /** Drive has this `version` of `productId` now. Nothing when it was removed or received anew meanwhile. */
    uploaded: (productId: string, version: number, sub: string) =>
      modify(sub, (l) =>
        l.pending.includes(productId) && l.records.some((r) => r.productId === productId && r.version === version)
          ? { ...l, pending: l.pending.filter((p) => p !== productId), updates: without(l.updates, productId) }
          : null,
      ),
    /**
     * A full read of Drive: `read` replaces the cache. Pending uploads and the ids in `sent` (the listing may lag) stay as
     * they are here; queued removals and the ids in `gone` stay out. The marks are read in this transaction, so an item
     * received or removed since the read started wins (only a flush or pull, one at a time, clears them).
     */
    replace: (read: readonly LibraryRecord[], sub: string, sent: ReadonlySet<string>, gone: ReadonlySet<string>) =>
      modify(sub, (l) => {
        const held = new Set([...l.pending, ...sent])
        const out = new Set([...l.removed, ...gone, ...held])
        // Written even when equal: another tab may have stored it already, and this tab's views must repaint.
        return { ...l, records: [...l.records.filter((r) => held.has(r.productId)), ...read.filter((r) => !out.has(r.productId))] }
      }),
  }
}

let shared: LibraryStore | undefined
export const sharedLibrary = () => (shared ??= createLibraryStore(openNoteDb()))
