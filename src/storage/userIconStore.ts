// The user icons and tool assignments of this browser (spec/usericon.md "Storage"): what Drive does not have yet and
// the removals it does not know. Kept in the note database, so it is cleared with the account's other local data.
import { iconEntries, sameJson, type Assignments } from '../model/userIcon'
import { type Db, DEVICE_STORE, NoteSaveError, openNoteDb } from './noteDb'
import { deviceFromJson } from './syncDevice'

const KEY = 'icons'

export type UserIcon = { sha256: string; svg: string }
/** `dirty`: the assignments changed here since Drive had them. */
export type UserIcons = { icons: UserIcon[]; pending: string[]; removed: string[]; tools: Assignments; dirty: boolean }
export type UserIconStore = ReturnType<typeof createUserIconStore>

function parse(raw: unknown): UserIcons {
  const { icons, pending, removed, tools, dirty } = (raw ?? {}) as Record<string, unknown>
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((p): p is string => typeof p === 'string') : [])
  return {
    icons: Array.isArray(icons) ? icons.filter((i): i is UserIcon => typeof i?.sha256 === 'string' && typeof i?.svg === 'string') : [],
    pending: ids(pending),
    removed: ids(removed),
    tools: iconEntries(tools),
    dirty: dirty === true,
  }
}

// shortcut: only this tab is told of a change, as for the library store.
const listeners = new Set<() => void>()

export function createUserIconStore(ndb: Db) {
  /** Read-modify-write in one transaction; `fn` returns null for no change. Throws unless the browser is account `sub`'s. */
  async function modify(sub: string, fn: (s: UserIcons) => UserIcons | null): Promise<void> {
    let changed = false
    try {
      await ndb.withDb(async (db) => {
        const tx = db.transaction([DEVICE_STORE], 'readwrite')
        tx.done.catch(() => {})
        const store = tx.objectStore(DEVICE_STORE)
        if (deviceFromJson(await store.get('device'))?.sub !== sub) throw new Error('another account')
        const next = fn(parse(await store.get(KEY)))
        if (next) await store.put(next, KEY)
        changed = next !== null
        await tx.done
      })
    } catch (e) {
      throw new NoteSaveError('could not write the icons', e)
    }
    if (changed) listeners.forEach((f) => f())
  }
  return {
    /** Never throws; an unreadable store reads as empty. */
    async read(): Promise<UserIcons> {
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
    add: (icons: readonly UserIcon[], sub: string) =>
      modify(sub, (s) => {
        const next = [...s.icons]
        const added: string[] = []
        for (const i of icons) {
          if (next.some((x) => x.sha256 === i.sha256)) continue
          next.push(i)
          added.push(i.sha256)
        }
        return { ...s, icons: next, pending: [...s.pending, ...added], removed: s.removed.filter((h) => !icons.some((i) => i.sha256 === h)) }
      }),
    remove: (sha256: string, sub: string) =>
      modify(sub, (s) => ({
        ...s,
        icons: s.icons.filter((i) => i.sha256 !== sha256),
        pending: s.pending.filter((h) => h !== sha256),
        removed: [...s.removed.filter((h) => h !== sha256), sha256],
      })),
    /** A change by the person: `change` gives the new assignments, or null for none. */
    assign: (change: (tools: Assignments) => Assignments | null, sub: string) =>
      modify(sub, (s) => {
        const tools = change(s.tools)
        return tools && { ...s, tools, dirty: true }
      }),
    /** The assignments merged with Drive's; `dirty` stays until `assignSent`. */
    merged: (merge: (tools: Assignments) => Assignments, sub: string) =>
      modify(sub, (s) => {
        const tools = merge(s.tools)
        return sameJson(tools, s.tools) ? null : { ...s, tools }
      }),
    /** Drive has these assignments now; a change made meanwhile stays to be sent. */
    assignSent: (sent: Assignments, sub: string) => modify(sub, (s) => (s.dirty && sameJson(s.tools, sent) ? { ...s, dirty: false } : null)),
    removalDone: (sha256: string, sub: string) =>
      modify(sub, (s) => (s.removed.includes(sha256) ? { ...s, removed: s.removed.filter((h) => h !== sha256) } : null)),
    uploaded: (sha256: string, sub: string) =>
      modify(sub, (s) => (s.pending.includes(sha256) ? { ...s, pending: s.pending.filter((h) => h !== sha256) } : null)),
    /** A full read of Drive: as for the library store, pending uploads and `sent` stay, queued removals and `gone` stay out. */
    replace: (read: readonly UserIcon[], sub: string, sent: ReadonlySet<string>, gone: ReadonlySet<string>) =>
      modify(sub, (s) => {
        const held = new Set([...s.pending, ...sent])
        const out = new Set([...s.removed, ...gone])
        // Picker order: what is here keeps its place.
        const next = s.icons.filter((i) => held.has(i.sha256) || (!out.has(i.sha256) && read.some((r) => r.sha256 === i.sha256)))
        for (const r of read) if (!out.has(r.sha256) && !next.some((i) => i.sha256 === r.sha256)) next.push(r)
        return sameJson(next, s.icons) ? null : { ...s, icons: next }
      }),
  }
}

let shared: UserIconStore | undefined
export const sharedUserIcons = () => (shared ??= createUserIconStore(openNoteDb()))
