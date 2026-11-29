// Puts the received items Drive does not have yet there (spec/market.md "Library record", drive-layout.md "Idempotent
// creation"): the assets, then the record. Reads the records back and trashes the removed ones. Port of `LibrarySync` of
// kkeujeok-client.
import { childrenQuery, DriveError, type DriveClient, kkeujeokIdQuery, RESUMABLE_CHUNK } from '../drive/driveClient'
import { isLibraryRecord, marketRecordDuplicates, type LibraryRecord } from '../model/marketRecord'
import type { AssetStore } from '../storage/assetStore'
import type { LibraryStore } from '../storage/libraryStore'
import type { SyncDeviceStore } from '../storage/syncDevice'
import { SIMPLE_MAX } from '../sync/syncRules'
import { md5Hex } from '../util/md5'

export type LibrarySyncDeps = {
  store: LibraryStore
  drive: DriveClient
  device: Pick<SyncDeviceStore, 'read' | 'update'>
  assets: Pick<AssetStore, 'get'>
  /** The id of a system folder, created when missing; null while the root is not known. */
  folderId: (kid: 'assets' | 'library') => Promise<string | null>
  /** The upload gate (root folder ready, token valid). */
  allowed: () => boolean
  online: () => boolean
  /** The `sub` signed in on this tab. */
  account: () => string | undefined
  onAssetConfirmed?: (hash: string) => void
  /** Fetches the assets of the records after a read. */
  wantAssets?: (hashes: string[]) => void
}

// One flush or pull at a time over all tabs.
// shortcut: without Web Locks only the calls of one tab are ordered.
const LOCK = 'kkeujeok-library'

export function createLibrarySync(d: LibrarySyncDeps) {
  const { drive, device, store } = d
  let tail: Promise<unknown> = Promise.resolve()

  /** The gate is open, and this tab and the browser are still the account's of the start. */
  const may = async (sub: string | null) => sub !== null && d.account() === sub && d.allowed() && d.online() && (await device.read()).sub === sub

  const intent = (kid: string, parentId: string | null) =>
    device.update((dev) => ({
      ...dev,
      createIntents: [...dev.createIntents.filter((i) => i.kkeujeokId !== kid), ...(parentId ? [{ kkeujeokId: kid, kind: 'library', parentId }] : [])],
    }))

  async function all(q: string, fields: string) {
    const out = []
    let pageToken: string | undefined
    do {
      const p = await drive.list(q, { fields: `nextPageToken,files(${fields})`, ...(pageToken && { pageToken }) })
      out.push(...p.files)
      pageToken = p.nextPageToken
    } while (pageToken)
    return out
  }

  /** A diary's PDF can pass the simple upload's limit. */
  async function upload(metadata: Record<string, unknown>, bytes: Uint8Array, fileId?: string) {
    const target = { metadata, ...(fileId && { fileId }) }
    if (bytes.length + JSON.stringify(metadata).length <= SIMPLE_MAX) return void (await drive.uploadSimple({ ...target, bytes }))
    const uri = await drive.startResumable({ ...target, size: bytes.length })
    for (let offset = 0; ; ) {
      const r = await drive.putResumable(uri, bytes.length, offset, bytes.subarray(offset, offset + RESUMABLE_CHUNK))
      if (r.file) return
      if (r.received <= offset) throw new DriveError('network') // stalled: the next flush starts again
      offset = r.received
    }
  }

  /** The record of `id` in file `fileId`; null for a file that is not one. */
  async function recordIn(fileId: string, id: string): Promise<LibraryRecord | null> {
    const bytes = await drive.downloadFile(fileId)
    let json: unknown
    try {
      json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    } catch {
      return null
    }
    return isLibraryRecord(json) && json.productId === id ? json : null
  }

  const duplicate = (f: { id: string; createdTime?: string }, version: number) => ({ id: f.id, version, createdTime: f.createdTime ?? '9999-12-31T23:59:59.999Z' })

  /** The files of `kid` that are records of `id`; any other file is left alone. */
  async function records(kid: string, id: string) {
    const out = []
    for (const f of await all(kkeujeokIdQuery(kid), 'id,createdTime')) {
      const r = await recordIn(f.id, id)
      if (r) out.push(duplicate(f, r.version))
    }
    return out
  }

  async function send(record: LibraryRecord, sub: string | null): Promise<boolean> {
    const id = record.productId
    for (const h of record.assets) {
      const rec = await d.assets.get(h)
      if (!rec || !(await may(sub))) return false
      const folder = await d.folderId('assets')
      if (!folder) return false
      const md5 = md5Hex(rec.bytes)
      const found = await all(kkeujeokIdQuery(`asset:${h}`), 'id,size,md5Checksum')
      if (!found.some((f) => f.size === rec.bytes.length && f.md5Checksum === md5)) {
        if (!(await may(sub))) return false
        const mimeType = rec.ext === 'jpg' ? 'image/jpeg' : rec.ext === 'pdf' ? 'application/pdf' : `image/${rec.ext}`
        await upload({ name: `${h}.${rec.ext}`, mimeType, parents: [folder], appProperties: { kkeujeokId: `asset:${h}` } }, rec.bytes)
      }
      d.onAssetConfirmed?.(h)
    }
    if (!(await may(sub))) return false
    const folder = await d.folderId('library')
    if (!folder) return false
    const kid = `item:${id}`
    await intent(kid, folder)
    let found = await records(kid, id)
    // Drive had this record and has none now: another device removed it, and the update must not bring it back.
    if (!found.length && (await store.read()).updates?.includes(id)) {
      if (!(await may(sub))) return false
      await store.dropped(id, sub!)
      await intent(kid, null)
      return false
    }
    // An older record on Drive does not stand for a newer one here.
    if (!found.some((f) => f.version >= record.version)) {
      if (!(await may(sub)) || !(await store.read()).pending.includes(id)) return false
      // An updated record rewrites its file; an update of a file never carries `parents`.
      const old = found.length ? marketRecordDuplicates({ items: found }).keep : undefined
      const metadata = { name: `${id}.json`, mimeType: 'application/json', ...(!old && { parents: [folder] }), appProperties: { kkeujeokId: kid } }
      await upload(metadata, new TextEncoder().encode(JSON.stringify(record)), old)
      found = await records(kid, id)
    }
    if (found.length > 1) {
      for (const f of marketRecordDuplicates({ items: found }).trash) {
        if (!(await may(sub))) return false
        await drive.update(f, { trashed: true })
      }
    }
    await intent(kid, null)
    return true
  }

  /** Every file of the record goes to Drive's trash; the assets stay. */
  async function trash(id: string, sub: string | null): Promise<boolean> {
    const kid = `item:${id}`
    await intent(kid, null)
    for (const f of await all(kkeujeokIdQuery(kid), 'id')) {
      // Received again meanwhile: not removed any more.
      if (!(await may(sub)) || !(await store.read()).removed.includes(id)) return false
      await drive.update(f.id, { trashed: true })
    }
    return true
  }

  async function flushNow(sent: Set<string>, gone: Set<string>) {
    try {
      const { sub } = await device.read()
      const l = await store.read()
      for (const id of l.removed) {
        if (!(await may(sub))) return
        try {
          if (await trash(id, sub)) {
            await store.removalDone(id, sub!)
            gone.add(id)
          }
        } catch {
          // stays queued
        }
      }
      for (const r of l.records) {
        if (!l.pending.includes(r.productId)) continue
        if (!(await may(sub))) return
        try {
          if (!(await store.read()).pending.includes(r.productId)) continue // removed while another was sent
          if (await send(r, sub)) {
            await store.uploaded(r.productId, r.version, sub!)
            sent.add(r.productId)
          }
        } catch {
          // stays pending
        }
      }
    } catch {
      // the next trigger tries again
    }
  }

  // shortcut: every read downloads every record; compare md5Checksum with the cache when someone has so many items that
  // this is slow.
  async function readNow(sent: Set<string>, gone: Set<string>): Promise<boolean> {
    try {
      const { sub } = await device.read()
      if (!(await may(sub))) return false
      const skip = new Set([...(await store.read()).removed, ...gone])
      const byId = new Map<string, { record: LibraryRecord; file: ReturnType<typeof duplicate> }[]>()
      // Every `.library` folder, so a duplicate one hides nothing.
      for (const folder of await all(kkeujeokIdQuery('library'), 'id')) {
        for (const f of await all(childrenQuery(folder.id), 'id,createdTime,appProperties')) {
          const kid = f.appProperties?.kkeujeokId
          if (!kid?.startsWith('item:')) continue
          const id = kid.slice(5)
          if (skip.has(id)) continue
          const record = await recordIn(f.id, id)
          if (record) byId.set(id, [...(byId.get(id) ?? []), { record, file: duplicate(f, record.version) }])
        }
      }
      const read: LibraryRecord[] = []
      const losers: string[] = []
      for (const files of byId.values()) {
        const r = marketRecordDuplicates({ items: files.map((f) => f.file) })
        read.push(files.find((f) => f.file.id === r.keep)!.record)
        losers.push(...r.trash)
      }
      // Only after everything was read: a failed read changes nothing.
      for (const f of losers) {
        if (!(await may(sub))) return false
        try {
          await drive.update(f, { trashed: true })
        } catch (e) {
          if (!(e instanceof DriveError)) throw e // else the next read repeats it
        }
      }
      if (!(await may(sub))) return false
      await store.replace(read, sub!, sent, gone)
      d.wantAssets?.([...new Set((await store.read()).records.flatMap((r) => r.assets))])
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

  const flush = () => chained(() => flushNow(new Set(), new Set()))

  return {
    /** Finishes the queued removals and sends every pending record; one that fails waits for the next call. Never rejects. */
    flush,
    /** `flush`, then reads the records of Drive into this browser. False when the read did not finish: the cache is then unchanged. */
    pull: () =>
      chained(async () => {
        const sent = new Set<string>()
        const gone = new Set<string>()
        await flushNow(sent, gone)
        return readNow(sent, gone)
      }),
    /** Gone from this browser at once; Drive follows when it can be reached. Rejects when the browser cannot be written. */
    async remove(productId: string): Promise<void> {
      await store.remove(productId, d.account() ?? '')
      try {
        await intent(`item:${productId}`, null)
      } catch {
        // the queued removal clears it again
      }
      void flush()
    },
  }
}
