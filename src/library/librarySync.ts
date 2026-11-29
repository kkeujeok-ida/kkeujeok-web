// Puts the received items Drive does not have yet there (spec/market.md "Library record", drive-layout.md "Idempotent
// creation"): the assets, then the record. Port of `LibrarySync.flush` of kkeujeok-client.
import { type DriveClient, kkeujeokIdQuery } from '../drive/driveClient'
import { isLibraryRecord, marketRecordDuplicates, type LibraryRecord } from '../model/marketRecord'
import type { AssetStore } from '../storage/assetStore'
import type { LibraryStore } from '../storage/libraryStore'
import type { SyncDeviceStore } from '../storage/syncDevice'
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
}

export function createLibrarySync(d: LibrarySyncDeps) {
  const { drive, device, store } = d
  let tail: Promise<void> = Promise.resolve()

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

  /** The files of `kid` that are records of `id`; any other file is left alone. */
  async function records(kid: string, id: string) {
    const out = []
    for (const f of await all(kkeujeokIdQuery(kid), 'id,createdTime')) {
      const bytes = await drive.downloadFile(f.id)
      let json: unknown
      try {
        json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      } catch {
        continue
      }
      if (isLibraryRecord(json) && json.productId === id) out.push({ id: f.id, version: json.version, createdTime: f.createdTime ?? '9999-12-31T23:59:59.999Z' })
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
        // A market asset is at most 2 MB: one simple upload.
        const mimeType = rec.ext === 'jpg' ? 'image/jpeg' : `image/${rec.ext}`
        await drive.uploadSimple({ metadata: { name: `${h}.${rec.ext}`, mimeType, parents: [folder], appProperties: { kkeujeokId: `asset:${h}` } }, bytes: rec.bytes })
      }
      d.onAssetConfirmed?.(h)
    }
    if (!(await may(sub))) return false
    const folder = await d.folderId('library')
    if (!folder) return false
    const kid = `item:${id}`
    await intent(kid, folder)
    let found = await records(kid, id)
    // An older record on Drive does not stand for a newer one here.
    if (!found.some((f) => f.version >= record.version)) {
      if (!(await may(sub))) return false
      const metadata = { name: `${id}.json`, mimeType: 'application/json', parents: [folder], appProperties: { kkeujeokId: kid } }
      await drive.uploadSimple({ metadata, bytes: new TextEncoder().encode(JSON.stringify(record)) })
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

  async function flushNow() {
    try {
      const { sub } = await device.read()
      const l = await store.read()
      for (const r of l.records) {
        if (!l.pending.includes(r.productId)) continue
        if (!(await may(sub))) return
        try {
          if (await send(r, sub)) await store.uploaded(r.productId, r.version)
        } catch {
          // stays pending
        }
      }
    } catch {
      // the next trigger tries again
    }
  }

  return {
    /** Sends every pending record; one that fails waits for the next call. Never rejects. Calls run one after another. */
    flush: () => (tail = tail.then(flushNow)),
  }
}
