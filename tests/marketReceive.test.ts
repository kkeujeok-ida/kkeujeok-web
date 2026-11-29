// @vitest-environment jsdom
// Story 65.8: receiving a product, its upload to Drive, and where it shows up.
import 'fake-indexeddb/auto'
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { I18nContext, createI18n } from '../src/i18n'
import { createLibrarySync } from '../src/library/librarySync'
import { createMarketApi, type Card } from '../src/market/api'
import type { MarketIdentity } from '../src/market/identity'
import { MarketScreen } from '../src/market/MarketScreen'
import { latestVersions, receiveProduct, receiving, updateOnce, type ReceiveDeps } from '../src/market/receive'
import { exportBrushFile } from '../src/render/brushFile'
import { createAssetStore } from '../src/storage/assetStore'
import { sharedLibrary } from '../src/storage/libraryStore'
import { deleteNoteDatabase, openNoteDb } from '../src/storage/noteDb'
import { createSyncDeviceStore } from '../src/storage/syncDevice'
import { turnTool } from '../src/storage/toolsOff'
import { userAssets } from '../src/storage/userAssets'
import { PenPopover } from '../src/ui/library/PenPopover'
import { UserImageTiles } from '../src/ui/library/UserImages'
import { sha256Hex } from '../src/util/sha256'
import { createFakeDrive } from './fakeDrive'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const BRUSH = '01920000-0000-7000-8000-000000000001'
const PAPER = '01920000-0000-7000-8000-000000000002'
const png = (last: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, last])

const ndb = openNoteDb()
const assets = createAssetStore(ndb)
const device = createSyncDeviceStore(ndb)
const received = vi.fn()
const deps: ReceiveDeps = { assets, library: sharedLibrary(), device, account: () => ({ sub: 's1', email: 'a@b.c' }), received, remove: async () => {} }

let host: HTMLElement
let root: Root
beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  vi.stubGlobal('createImageBitmap', async () => ({ width: 100, height: 100, close() {} }))
})
afterEach(async () => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  await deleteNoteDatabase()
})

const wait = () => act(() => new Promise((r) => setTimeout(r, 50)))
const render = async (el: ReactElement) => {
  const i18n = createI18n({ navigatorLanguage: 'ko-KR', storage: { getItem: () => null, setItem: () => {} }, applyLang: () => {} })
  await act(async () => root.render(createElement(I18nContext.Provider, { value: i18n }, el)))
  await wait()
}

const card = (productId: string, kind: Card['kind']): Card => ({ productId, kind, title: `T-${kind}`, uploader: 'u', photoUrl: 'https://r2/p', likes: 0, downloads: 0 })
const identity: MarketIdentity = { getToken: () => 'h.e30.s', subscribe: () => () => {}, account: () => 'a', signIn: async () => {}, refresh: async () => null, forget: () => {} }

/** A server that has the two products; `sha` overrides the answered hash. */
async function server(files: Record<string, Uint8Array>, sha?: string, version = 1) {
  const cards = [card(BRUSH, 'brush'), card(PAPER, 'paper')].map((c) => ({ ...c, version: 1 }))
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (url.startsWith('https://r2/file/')) return new Response(files[url.slice('https://r2/file/'.length)] as BodyInit)
    const path = url.slice('http://api.test'.length)
    const id = path.split('/')[3] ?? ''
    const body =
      path === '/v1/terms' ? { version: 'v', accepted: true }
      : path === '/v1/me' ? { nickname: 'me', blocked: false }
      : path === '/v1/market' ? { popular: [], latest: cards, brushes: [], papers: [] }
      : path.endsWith('/file') ? { url: `https://r2/file/${id}`, sha256: sha ?? (await sha256Hex(files[id]!)), size: files[id]!.length, version }
      : { ...cards.find((c) => c.productId === id), description: '', liked: false, photos: [] }
    void init
    return new Response(JSON.stringify(body))
  })
  vi.stubGlobal('fetch', fetch)
  const api = createMarketApi({ baseUrl: 'http://api.test', identity })
  await api.terms()
  return { api, fetch }
}

async function brushFile() {
  const tip = png(1)
  const hash = await sha256Hex(tip)
  const built = await exportBrushFile({ name: 'Chalk', tool: 'pen', brush: { tip: { asset: hash } } }, { get: async () => ({ ext: 'png', bytes: tip }) } as never)
  if ('error' in built) throw new Error(built.error)
  return { bytes: built.bytes, hash }
}

test('receive saves assets and record, uploads later, and shows in the pen popover and picker', async () => {
  const brush = await brushFile()
  const paper = png(2)
  const { api, fetch } = await server({ [BRUSH]: brush.bytes, [PAPER]: paper })
  await receiveProduct(api, card(BRUSH, 'brush'), deps)
  await receiveProduct(api, card(PAPER, 'paper'), deps)
  const r2 = fetch.mock.calls.find(([u]) => u.startsWith('https://r2/'))![1]
  expect(r2.credentials).toBe('omit')
  expect(r2.headers).toBeUndefined()
  expect(await assets.get(brush.hash)).not.toBeNull()
  expect((await sharedLibrary().read()).pending).toEqual([BRUSH, PAPER])
  expect(userAssets.list('paper')).toHaveLength(0) // not counted in the 20

  // Offline keeps pending; the next flush uploads each once.
  const fake = createFakeDrive()
  let online = false
  const sync = createLibrarySync({ store: sharedLibrary(), drive: fake, device, assets, folderId: async (kid) => `folder-${kid}`, allowed: () => true, online: () => online, account: () => 's1' })
  await sync.flush()
  expect((await sharedLibrary().read()).pending).toHaveLength(2)
  expect(fake.items.size).toBe(0)
  online = true
  await sync.flush()
  await sync.flush()
  expect((await sharedLibrary().read()).pending).toEqual([])
  const kids = [...fake.items.values()].map((i) => i.appProperties.kkeujeokId).sort()
  expect(kids).toEqual([`asset:${brush.hash}`, `asset:${await sha256Hex(paper)}`, `item:${BRUSH}`, `item:${PAPER}`].sort())
  expect((await device.read()).createIntents).toEqual([])

  const onChange = vi.fn()
  const popover = () => createElement(PenPopover, { pen: { tool: 'pen', color: '#000000', width: 2, usePressure: true }, anchor: null, tool: 'x', recent: [], canDelete: true, onChange, onRecent: () => {}, onDelete: () => {}, onClose: () => {} })
  await render(popover())
  const chip = () => document.querySelector<HTMLButtonElement>('.pen-received button')
  expect(chip()!.textContent).toBe('') // the icon only
  expect(chip()!.getAttribute('aria-label')).toBe('T-brush')
  act(() => chip()!.click())
  expect(onChange).toHaveBeenCalledWith({ tool: 'pen', width: 2, usePressure: true, brush: { tip: { asset: brush.hash } }, market: BRUSH })
  act(() => turnTool(BRUSH, true))
  expect(chip()).toBeNull()
  turnTool(BRUSH, false)

  await render(createElement(UserImageTiles, { kind: 'paper', images: { addUser: async () => ({ hash: '' }), userUrl: () => null }, name: 'p', isSelected: () => false, onPick: () => {} }))
  expect(host.textContent).toContain('T-paper')
  expect(host.querySelector('[aria-label^="삭제"]')).toBeNull()

  // Logout deletes the note database, and the records with it.
  await deleteNoteDatabase()
  expect((await sharedLibrary().read()).records).toEqual([])
})

test('[받기]: a wrong hash saves nothing; then 받는 중, 받음 and the snackbar', async () => {
  const paper = png(3)
  const bad = await server({ [PAPER]: paper }, 'f'.repeat(64))
  await expect(receiveProduct(bad.api, card(PAPER, 'paper'), deps)).rejects.toThrow('invalidFile')
  expect((await sharedLibrary().read()).records).toEqual([])
  expect(await assets.get(await sha256Hex(paper))).toBeNull()

  const { api } = await server({ [PAPER]: paper })
  await render(createElement(MarketScreen, { api, identity, receive: deps, onBack: () => {} }))
  await act(async () => host.querySelectorAll<HTMLButtonElement>('.market-card')[1]!.click())
  await wait()
  const button = () => host.querySelector<HTMLButtonElement>('.market-choices .btn-primary')!
  expect(button().textContent).toBe('받기')
  act(() => button().click())
  expect(button().textContent).toBe('받는 중')
  await wait()
  expect(button().textContent).toBe('받음')
  expect(host.querySelector('.market-notice')!.textContent).toBe('속지 목록에 추가했어요')
  expect(received).toHaveBeenCalled()
})

test('update: only on a good file; rewrites the same Drive file and keeps unknown keys; a removed item stays removed', async () => {
  const old = png(4)
  const next = png(5)
  await device.adoptAccount('s1', 'a@b.c')
  const library = sharedLibrary()
  const record = { productId: PAPER, version: 1, kind: 'paper' as const, name: 'Old', assets: [await sha256Hex(old)], extra: 7 }
  await assets.put(record.assets[0]!, 'png', old)
  await library.add(record, 's1')
  const fake = createFakeDrive()
  const sync = createLibrarySync({ store: library, drive: fake, device, assets, folderId: async (kid) => `folder-${kid}`, allowed: () => true, online: () => true, account: () => 's1' })
  await sync.flush()
  const files = () => [...fake.items.values()].filter((i) => i.appProperties.kkeujeokId === `item:${PAPER}`)
  const first = files()[0]!.id

  const bad = await server({ [PAPER]: next }, 'f'.repeat(64))
  await expect(updateOnce(bad.api, record, deps)).rejects.toThrow('invalidFile')
  expect((await library.read()).records).toEqual([record])

  const { api } = await server({ [PAPER]: next }, undefined, 2)
  await updateOnce(api, record, deps)
  const updated = { ...record, version: 2, name: 'T-paper', assets: [await sha256Hex(next)] }
  expect(await library.read()).toEqual({ records: [updated], pending: [PAPER], removed: [], updates: [PAPER] })
  await sync.flush()
  expect(files().map((f) => f.id)).toEqual([first])
  expect(JSON.parse(new TextDecoder().decode(await fake.downloadFile(first)))).toEqual(updated)

  // Removed while the update ran: reported, and [받기] does not wait for the update.
  const running = updateOnce(api, record, deps)
  expect(receiving(PAPER)).toBeUndefined()
  await library.remove(PAPER, 's1')
  await expect(running).rejects.toThrow('removed')
  expect((await library.read()).records).toEqual([])

  // Another device removed the file: a pending update does not create it again; a first upload does.
  await library.add(record, 's1')
  await sync.flush()
  await library.update({ ...record, version: 2 }, 's1')
  for (const f of files()) await fake.update(f.id, { trashed: true })
  await sync.flush()
  expect(files().filter((f) => !f.trashed)).toEqual([])
  expect(await library.read()).toEqual({ records: [], pending: [], removed: [] })
  await library.add(record, 's1')
  await library.update({ ...record, version: 2 }, 's1')
  await sync.flush()
  expect(files().filter((f) => !f.trashed)).toHaveLength(1)
})

test('new versions: asked in chunks of 100; a failed chunk offers nothing', async () => {
  const ids = Array.from({ length: 150 }, (_, i) => `p${i}`)
  const versions = vi.fn(async (chunk: string[]) => {
    if (chunk.length < 100) throw new Error('asleep')
    return [{ productId: chunk[0]!, version: 3 }]
  })
  expect(await latestVersions({ versions }, ids)).toEqual({ p0: 3 })
  expect(versions.mock.calls.map(([c]) => c.length)).toEqual([100, 50])
})
