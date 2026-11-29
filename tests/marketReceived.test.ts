// @vitest-environment jsdom
// Story 65.9: records read back from Drive, their removal, and the received screen.
import 'fake-indexeddb/auto'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'
import { DriveError } from '../src/drive/driveClient'
import { I18nContext, createI18n } from '../src/i18n'
import { createLibrarySync } from '../src/library/librarySync'
import type { MarketIdentity } from '../src/market/identity'
import { MarketScreen } from '../src/market/MarketScreen'
import type { LibraryRecord } from '../src/model/marketRecord'
import { createImageHost } from '../src/render/imageHost'
import { createAssetStore } from '../src/storage/assetStore'
import { sharedLibrary } from '../src/storage/libraryStore'
import { deleteNoteDatabase, openNoteDb } from '../src/storage/noteDb'
import { createSyncDeviceStore } from '../src/storage/syncDevice'
import { createFakeDrive, type FakeDrive } from './fakeDrive'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const ID = '01920000-0000-7000-8000-000000000002'
const HASH = 'a'.repeat(64)
const record = (version: number, name = `v${version}`): LibraryRecord => ({ productId: ID, version, kind: 'paper', name, assets: [HASH] })

const ndb = openNoteDb()
const device = createSyncDeviceStore(ndb)
const library = sharedLibrary()
afterEach(() => deleteNoteDatabase())

/** A file another device put on Drive. */
const put = (drive: FakeDrive, kid: string, parent: string, body: unknown) =>
  drive.uploadSimple({ metadata: { name: kid, parents: [parent], appProperties: { kkeujeokId: kid } }, bytes: new TextEncoder().encode(JSON.stringify(body)) })

async function setup() {
  await device.adoptAccount('s1', 'a@b.c')
  const drive = createFakeDrive()
  const folder = await drive.create({ name: '.library', parents: ['root'], appProperties: { kkeujeokId: 'library' } })
  const net = { online: true }
  const wantAssets = vi.fn()
  const sync = createLibrarySync({
    store: library,
    drive,
    device,
    assets: createAssetStore(ndb),
    folderId: async () => folder.id,
    allowed: () => true,
    online: () => net.online,
    account: () => 's1',
    wantAssets,
  })
  const alive = () => drive.byKkeujeokId(`item:${ID}`).filter((i) => !i.trashed)
  return { drive, folder, net, sync, wantAssets, alive }
}

test('pull shows a record of another device with the higher version and wants its assets; a failed read keeps the cache', async () => {
  const { drive, folder, sync, wantAssets, alive } = await setup()
  await put(drive, `item:${ID}`, folder.id, record(1))
  await put(drive, `item:${ID}`, folder.id, record(2))
  const junk = await put(drive, `item:${ID}`, folder.id, { productId: 'x' })
  expect(await sync.pull()).toBe(true)
  expect((await library.read()).records).toEqual([record(2)])
  expect(wantAssets).toHaveBeenCalledWith([HASH])
  expect(alive()).toHaveLength(2) // version 1 is trashed, the file that is no record is left alone
  expect(drive.items.get(junk.id)!.trashed).toBe(false)

  drive.failAt('downloadFile', drive.count('downloadFile') + 1, new DriveError('network'))
  expect(await sync.pull()).toBe(false)
  expect((await library.read()).records).toEqual([record(2)])
})

test('offline removal is queued and not resurrected, then trashes every file and no asset; writes during a read win', async () => {
  const { drive, folder, net, sync, alive } = await setup()
  const asset = await put(drive, `asset:${HASH}`, 'root', 'bytes')
  await put(drive, `item:${ID}`, folder.id, record(1))
  await put(drive, `item:${ID}`, folder.id, record(1))
  await sync.pull()
  await put(drive, `item:${ID}`, folder.id, record(1))
  net.online = false
  await sync.remove(ID)
  expect(await library.read()).toEqual({ records: [], pending: [], removed: [ID] })
  expect(await sync.pull()).toBe(false)
  expect(alive()).toHaveLength(2)
  net.online = true
  expect(await sync.pull()).toBe(true)
  expect(await library.read()).toEqual({ records: [], pending: [], removed: [] })
  expect(alive()).toHaveLength(0)
  expect(drive.items.get(asset.id)!.trashed).toBe(false)

  // Another tab receives, then removes, while a read is on its way: the read undoes neither.
  await put(drive, `item:${ID}`, folder.id, record(1))
  let during = () => library.add(record(3), 's1')
  const download = drive.downloadFile
  drive.downloadFile = async (f) => (await during(), download(f))
  await sync.pull()
  expect((await library.read()).records).toEqual([record(3)])
  during = () => library.remove(ID, 's1')
  await sync.pull()
  expect((await library.read()).records).toEqual([])
})

test('want fetches a failed asset again', () => {
  const sync = { subscribe: () => () => {}, state: () => 'failed', retry: vi.fn(), ensure: vi.fn(async () => {}) }
  createImageHost({ store: createAssetStore(ndb), sync: sync as never }).want([HASH])
  expect(sync.retry).toHaveBeenCalledWith(HASH, '')
})

test('writes of another account are refused, and logout clears the records and queued removals', async () => {
  await device.adoptAccount('s1', 'a@b.c')
  await library.add(record(1), 's1')
  await expect(library.replace([], 's2', new Set(), new Set())).rejects.toThrow()
  await expect(library.remove(ID, 's2')).rejects.toThrow()
  await library.remove(ID, 's1')
  await deleteNoteDatabase()
  expect(await library.read()).toEqual({ records: [], pending: [], removed: [] })
})

test('the received screen opens without the server and removes only after the confirmation', async () => {
  await device.adoptAccount('s1', 'a@b.c')
  await library.add(record(1, 'Lines'), 's1')
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const remove = vi.fn(async (id: string) => void (await library.remove(id, 's1')))
  const identity: MarketIdentity = { getToken: () => null, subscribe: () => () => {}, account: () => 'a', signIn: async () => {}, refresh: async () => null, forget: () => {} }
  const i18n = createI18n({ navigatorLanguage: 'ko-KR', storage: { getItem: () => null, setItem: () => {} }, applyLang: () => {} })
  const wait = () => act(() => new Promise((r) => setTimeout(r, 50)))
  const click = async (text: string, last = false) => {
    const found = [...host.querySelectorAll('button')].filter((b) => b.textContent!.includes(text))
    await act(async () => (last ? found.at(-1) : found[0])!.click())
    await wait()
  }
  const receive = { assets: createAssetStore(ndb), library, device, account: () => ({ sub: 's1', email: 'a@b.c' }), received: () => {}, remove }
  await act(async () => root.render(createElement(I18nContext.Provider, { value: i18n }, createElement(MarketScreen, { identity, receive, onBack: () => {} }))))
  await click('프로필')
  await click('받은 상품')
  await click('Lines')
  // Dropped by a read while open: the popup and its history entry go, the heading takes the focus.
  await act(() => library.replace([], 's1', new Set(), new Set()))
  expect(host.querySelector('[role="dialog"]')).not.toBeNull() // still pending here
  await library.uploaded(ID, 1, 's1')
  await act(() => library.replace([], 's1', new Set(), new Set()))
  await wait()
  expect(host.querySelector('[role="dialog"]')).toBeNull()
  expect(window.history.state?.marketPopup).toBeUndefined()
  expect(document.activeElement?.id).toBe('market-title')
  const seen = vi.fn()
  const unsubscribe = library.subscribe(seen)
  await library.replace([], 's1', new Set(), new Set())
  expect(seen).toHaveBeenCalledTimes(1) // nothing changed, still told
  unsubscribe()
  await act(() => library.add(record(1, 'Lines'), 's1'))
  await wait()
  await click('Lines')
  await click('내 끄적에서 제거')
  expect(remove).not.toHaveBeenCalled()
  await click('내 끄적에서 제거', true)
  expect(remove).toHaveBeenCalledWith(ID)
  expect(host.textContent).toContain('아직 받은 상품이 없어요.')
  act(() => root.unmount())
  host.remove()
})
