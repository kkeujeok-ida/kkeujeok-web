// @vitest-environment jsdom
// Story 67.4: receiving a diary (real pdf.js on a sample file), its upload to Drive, and the note made from it.
import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { I18nContext, createI18n } from '../src/i18n'
import { createLibrarySync } from '../src/library/librarySync'
import type { Card, MarketApi } from '../src/market/api'
import { noteFromDiary } from '../src/market/diaryNote'
import { DiaryPages } from '../src/market/DiaryPages'
import { receiveProduct, type ReceiveDeps } from '../src/market/receive'
import type { DiaryMarks } from '../src/market/validation'
import type { Note } from '../src/model/note'
import type { PdfJs } from '../src/model/pdfParse'
import { diaryCoverSize } from '../src/render/pdfThumb'
import { createAssetStore } from '../src/storage/assetStore'
import { sharedLibrary } from '../src/storage/libraryStore'
import { openNoteDb } from '../src/storage/noteDb'
import { createSyncDeviceStore } from '../src/storage/syncDevice'
import { diaryPapers, receivedImages } from '../src/ui/library/received'
import { sha256Hex } from '../src/util/sha256'
import { createFakeDrive } from './fakeDrive'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const ID = '01920000-0000-7000-8000-000000000009'
const load = () => import('pdfjs-dist/legacy/build/pdf.mjs') as unknown as Promise<PdfJs>
const sample = (name: string) => new Uint8Array(readFileSync(join(process.cwd(), '../test/pdf', name)))
const card: Card = { productId: ID, kind: 'diary', title: ' Planner.pdf ', uploader: 'u', photoUrl: 'p', likes: 0, downloads: 0 }

test('a received diary: record, Drive asset, paper pages, new note', async () => {
  const bytes = sample('mixed.pdf')
  const sha256 = await sha256Hex(bytes)
  const ndb = openNoteDb()
  const assets = createAssetStore(ndb)
  const device = createSyncDeviceStore(ndb)
  const deps: ReceiveDeps = { assets, library: sharedLibrary(), device, account: () => ({ sub: 's1', email: 'a@b.c' }), received: () => {}, remove: async () => {}, pdfjs: load }
  const api = (pages: unknown) => ({ file: async () => ({ url: 'u', sha256, version: 1, pages }), download: async () => bytes }) as unknown as MarketApi

  await expect(receiveProduct(api({ cover: 0, papers: [99] }), card, deps)).rejects.toThrow('invalidFile')
  await expect(receiveProduct(api(undefined), card, deps)).rejects.toThrow('invalidFile')
  expect(await assets.get(sha256)).toBeNull()

  const record = await receiveProduct(api({ cover: 0, papers: [1] }), card, deps)
  expect(record).toMatchObject({ kind: 'diary', assets: [sha256], cover: 0, papers: [{ page: 1 }] })
  expect((await sharedLibrary().read()).records).toEqual([record])
  expect(diaryPapers([record]).map((p) => p.paper.page)).toEqual([1])
  expect(receivedImages([record], 'paper', [])).toEqual([])

  const fake = createFakeDrive()
  const sync = createLibrarySync({ store: sharedLibrary(), drive: fake, device, assets, folderId: async (kid) => `folder-${kid}`, allowed: () => true, online: () => true, account: () => 's1' })
  await sync.flush()
  expect((await sharedLibrary().read()).pending).toEqual([])
  expect([...fake.items.values()].map((i) => i.mimeType)).toContain('application/pdf')

  const notes: Note[] = []
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 1])
  const d = { asset: async () => bytes, assets, write: async (n: Note) => void notes.push(n), editedBy: 'test', load, cover: async () => jpeg }
  expect(await noteFromDiary(record, d)).toHaveProperty('noteId')
  const note = notes[0]!
  expect(note.meta).toEqual({ title: ' Planner.pdf ', coverId: `cover:user-${await sha256Hex(jpeg)}` })
  expect(note.pages).toHaveLength(record.pageCount!)
  expect(note.pages[1]!.background).toMatchObject({ type: 'pdf', asset: sha256, page: 1 })

  await noteFromDiary(record, { ...d, cover: async () => null })
  expect(notes[1]!.meta).toEqual({ title: ' Planner.pdf ' })
  expect(await noteFromDiary(record, { ...d, asset: async () => null })).toEqual({ error: 'noFile' })
  expect(notes).toHaveLength(2)
})

test('the cover size', () => {
  expect(diaryCoverSize(595, 842)).toEqual([724, 1024])
  expect(diaryCoverSize(100, 3200)).toEqual([64, 2048])
  expect(diaryCoverSize(10, 641)).toBeNull()
})

test('the page marks: one cover, ascending papers', async () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const i18n = createI18n({ navigatorLanguage: 'ko-KR', storage: { getItem: () => null, setItem: () => {} }, applyLang: () => {} })
  let marks: DiaryMarks = { cover: 0, papers: [2] }
  const onChange = vi.fn((m: DiaryMarks) => void (marks = m))
  const file = new Blob()
  const render = () => act(async () => root.render(createElement(I18nContext.Provider, { value: i18n }, createElement(DiaryPages, { file, pageCount: 3, marks, onChange }))))
  const box = (label: string) => host.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!
  await render()
  await act(async () => box('2페이지 표지').click())
  await render()
  await act(async () => box('1페이지 속지').click())
  expect(marks).toEqual({ cover: 1, papers: [0, 2] })
  act(() => root.unmount())
})
