// Puts the user icons and assignments Drive does not have yet there, trashes the removed ones and reads them back
// (spec/usericon.md "Storage", "Assignments").
import { childrenQuery, DriveError, type DriveClient, kkeujeokIdQuery } from '../drive/driveClient'
import { driveDuplicatesRule } from '../drive/duplicates'
import { validateToolIcon } from '../model/toolIcon'
import { iconHash, userIconMerge, type Assignments } from '../model/userIcon'
import type { SyncDeviceStore } from '../storage/syncDevice'
import type { UserIcon, UserIconStore } from '../storage/userIconStore'
import { md5Hex } from '../util/md5'

export type IconSyncDeps = {
  store: UserIconStore
  drive: DriveClient
  device: Pick<SyncDeviceStore, 'read' | 'update'>
  /** The id of `.icons`, created when missing; null while the root is not known. */
  folderId: (kid: 'icons') => Promise<string | null>
  allowed: () => boolean
  online: () => boolean
  account: () => string | undefined
}

const LOCK = 'kkeujeok-icons'
const FIELDS = 'id,createdTime,md5Checksum,appProperties'
type Found = { id: string; createdTime?: string; md5Checksum?: string; appProperties?: Record<string, string> }
type AssignDoc = Record<string, unknown> & { tools: Record<string, unknown> }
const bytesOf = (text: string) => new TextEncoder().encode(text)

export function createIconSync(d: IconSyncDeps) {
  const { drive, device, store } = d
  let tail: Promise<unknown> = Promise.resolve()

  /** The account of the start is still the one here and Drive can be written; else the job stops. */
  async function must(sub: string | null): Promise<string> {
    if (sub !== null && d.account() === sub && d.allowed() && d.online() && (await device.read()).sub === sub) return sub
    throw new DriveError('network')
  }

  const intent = (kid: string, parentId: string | null) =>
    device.update((dev) => ({
      ...dev,
      createIntents: [...dev.createIntents.filter((i) => i.kkeujeokId !== kid), ...(parentId ? [{ kkeujeokId: kid, kind: 'library', parentId }] : [])],
    }))

  async function folder(): Promise<string> {
    const id = await d.folderId('icons')
    if (!id) throw new DriveError('network')
    return id
  }

  async function all(q: string): Promise<Found[]> {
    const out: Found[] = []
    let pageToken: string | undefined
    do {
      const p = await drive.list(q, { fields: `nextPageToken,files(${FIELDS})`, ...(pageToken && { pageToken }) })
      out.push(...p.files)
      pageToken = p.nextPageToken
    } while (pageToken)
    return out
  }

  const keepOne = (kid: string, files: Found[]) =>
    (driveDuplicatesRule({ kkeujeokId: kid, items: files.map((f) => ({ id: f.id, createdTime: f.createdTime ?? '9999-12-31T23:59:59.999Z' })) }) as { keep: string }).keep

  async function trashOthers(files: Found[], keep: string, sub: string | null) {
    for (const f of files) {
      if (f.id === keep) continue
      await must(sub)
      await drive.update(f.id, { trashed: true })
    }
  }

  /** The text of the file when its bytes have `hash` and are an icon; `cached` saves the download. */
  async function iconIn(f: Found, hash: string, cached?: string): Promise<string | null> {
    if (cached !== undefined && f.md5Checksum === md5Hex(bytesOf(cached))) return cached
    const bytes = await drive.downloadFile(f.id)
    let text: string
    try {
      // A BOM stays: such bytes do not have the hash of an icon.
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    } catch {
      return null
    }
    return (await iconHash(text)) === hash && validateToolIcon(text).ok ? text : null
  }

  async function validFiles(icon: UserIcon) {
    const out: Found[] = []
    for (const f of await all(kkeujeokIdQuery(`icon:${icon.sha256}`))) if ((await iconIn(f, icon.sha256, icon.svg)) !== null) out.push(f)
    return out
  }

  async function send(icon: UserIcon, sub: string | null) {
    await must(sub)
    const parent = await folder()
    const kid = `icon:${icon.sha256}`
    await intent(kid, parent)
    let found = await validFiles(icon)
    if (!found.length) {
      await must(sub)
      if (!(await store.read()).pending.includes(icon.sha256)) return
      const metadata = { name: `${icon.sha256}.svg`, mimeType: 'image/svg+xml', parents: [parent], appProperties: { kkeujeokId: kid } }
      await drive.uploadSimple({ metadata, bytes: bytesOf(icon.svg) })
      found = await validFiles(icon)
    }
    if (found.length > 1) await trashOthers(found, keepOne(kid, found), sub)
    await intent(kid, null)
  }

  /** The assignment files that can be read, with their content. */
  async function assignFiles() {
    const out: { file: Found; doc: AssignDoc }[] = []
    for (const file of await all(kkeujeokIdQuery('iconassign'))) {
      const bytes = await drive.downloadFile(file.id)
      let doc: unknown
      try {
        doc = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      } catch {
        continue
      }
      const { version, tools } = (doc ?? {}) as { version?: unknown; tools?: unknown }
      if (!Array.isArray(doc) && version === 1 && typeof tools === 'object' && tools !== null && !Array.isArray(tools)) out.push({ file, doc: doc as AssignDoc })
    }
    return out
  }

  /** Merges Drive and this browser, and writes whichever lags. */
  async function syncAssign(who: string | null) {
    const sub = await must(who)
    const files = await assignFiles()
    if (!files.length && !(await store.read()).dirty) return
    const keepId = files.length ? keepOne('iconassign', files.map((f) => f.file)) : null
    const keep = files.find((f) => f.file.id === keepId)
    const ordered = keep ? [keep, ...files.filter((f) => f !== keep)] : []
    await must(sub)
    await store.merged((local) => ordered.reduce<Assignments>((tools, f) => userIconMerge({ local: tools, remote: f.doc.tools }).tools, local), sub)
    const after = await store.read()
    if (!keep || userIconMerge({ local: after.tools, remote: keep.doc.tools }).upload) {
      // An icon is uploaded before an assignment that names it.
      if (Object.values(after.tools).some((e) => e.icon !== null && after.pending.includes(e.icon))) return
      const parent = await folder()
      await must(sub)
      const bytes = bytesOf(JSON.stringify({ ...keep?.doc, version: 1, tools: after.tools }))
      if (keep) await drive.uploadSimple({ fileId: keep.file.id, metadata: {}, bytes })
      else {
        await intent('iconassign', parent)
        await drive.uploadSimple({ metadata: { name: 'tools.json', mimeType: 'application/json', parents: [parent], appProperties: { kkeujeokId: 'iconassign' } }, bytes })
        await intent('iconassign', null)
      }
    }
    if (keep) await trashOthers(files.map((f) => f.file), keep.file.id, sub)
    await store.assignSent(after.tools, sub)
  }

  async function flushNow(sent: Set<string>, gone: Set<string>) {
    try {
      const { sub } = await device.read()
      const s = await store.read()
      for (const hash of s.removed) {
        try {
          await must(sub)
          await intent(`icon:${hash}`, null)
          let again = false
          for (const f of await all(kkeujeokIdQuery(`icon:${hash}`))) {
            await must(sub)
            if (!(await store.read()).removed.includes(hash)) {
              again = true // added again meanwhile
              break
            }
            await drive.update(f.id, { trashed: true })
          }
          if (again) continue
          await store.removalDone(hash, sub!)
          gone.add(hash)
        } catch {
          // stays queued
        }
      }
      for (const icon of s.icons) {
        if (!s.pending.includes(icon.sha256)) continue
        try {
          await send(icon, sub)
          await store.uploaded(icon.sha256, sub!)
          sent.add(icon.sha256)
        } catch {
          // stays pending
        }
      }
      if ((await store.read()).dirty) await syncAssign(sub)
    } catch {
      // the next trigger tries again
    }
  }

  // shortcut: duplicate `.icons` folders are all read but not merged, as for `.assets` on the web.
  async function readNow(sent: Set<string>, gone: Set<string>): Promise<boolean> {
    try {
      const sub = await must((await device.read()).sub)
      const cache = new Map((await store.read()).icons.map((i) => [i.sha256, i.svg]))
      const byHash = new Map<string, { svg: string; files: Found[] }>()
      for (const dir of await all(kkeujeokIdQuery('icons'))) {
        for (const f of await all(childrenQuery(dir.id))) {
          const kid = f.appProperties?.kkeujeokId
          if (!kid?.startsWith('icon:')) continue
          const hash = kid.slice(5)
          const svg = await iconIn(f, hash, cache.get(hash))
          if (svg === null) continue
          const e = byHash.get(hash) ?? { svg, files: [] }
          e.files.push(f)
          byHash.set(hash, e)
        }
      }
      for (const [hash, e] of byHash) if (e.files.length > 1) await trashOthers(e.files, keepOne(`icon:${hash}`, e.files), sub)
      await must(sub)
      await store.replace([...byHash].map(([sha256, e]) => ({ sha256, svg: e.svg })), sub, sent, gone)
      await syncAssign(sub)
      return true
    } catch {
      return false
    }
  }

  function chained<T>(job: () => Promise<T>): Promise<T> {
    const locks = globalThis.navigator?.locks
    const run = tail.then(() => (locks ? (locks.request(LOCK, job) as Promise<T>) : job()))
    tail = run.then(
      () => {},
      () => {},
    )
    return run
  }

  return {
    /** Never rejects; what fails waits for the next call. */
    flush: () => chained(() => flushNow(new Set(), new Set())),
    /** `flush`, then reads Drive into this browser; false when the read did not finish. */
    pull: () =>
      chained(async () => {
        const sent = new Set<string>()
        const gone = new Set<string>()
        await flushNow(sent, gone)
        return readNow(sent, gone)
      }),
  }
}
