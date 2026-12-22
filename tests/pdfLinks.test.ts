// @vitest-environment jsdom
import 'fake-indexeddb/auto'
// PDF links (spec pdf.md "Following a link"): what pdf.js reads from test/pdf/links.pdf, and which presses follow one.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, createElement } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { defaultPen } from '../src/model/pen'
import { type PdfLinkTo, pdfLinkHit } from '../src/model/pdfRules'
import { History } from '../src/ops/history'
import { createNote } from '../src/ops/ops'
import { clearSessionHistories } from '../src/ops/sessionHistories'
import { deleteNoteDatabase } from '../src/storage/noteDb'
import { type NoteStore, openNoteStore } from '../src/storage/noteStore'
import { savesSettled } from '../src/storage/saveQueue'
import { createPdfPages, readPdfLinks } from '../src/render/pdfPages'
import { NoteEditor } from '../src/ui/library/NoteEditor'
import { type LinkGoal, Writer } from '../src/ui/library/writer'
import { type Mounted, mountUi, sleep } from './syncUiHarness'
import { NID, PA, PB, mkNote } from './uploadHarness'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

test('links.pdf: explicit and named destinations and URIs; JavaScript and other-document actions are left out', async () => {
  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = lib.getDocument({ data: new Uint8Array(readFileSync(join(process.cwd(), '../test/pdf/links.pdf'))), verbosity: 0 })
  const doc = await task.promise
  const read = await readPdfLinks(doc, 0)
  expect(read.pageCount).toBe(3)
  // The middle of each of the six annotations, top to bottom, on the 612 x 792 page.
  const at = (y: number) => pdfLinkHit({ box: [0, 0, 612, 792], rotate: 0, userUnit: 1, ...read, point: [100, y] })
  expect([97, 147, 197, 247, 297, 347].map(at)).toEqual([{ page: 2 }, { page: 1 }, { uri: 'https://example.com/kkeujeok' }, null, null, null])
  expect((await readPdfLinks(doc, 1)).links).toMatchObject([{ page: 0 }])
  await task.destroy()
})

test('createPdfPages.links reads the stored PDF once asked and keeps the result', async () => {
  const bytes = new Uint8Array(readFileSync(join(process.cwd(), '../test/pdf/links.pdf')))
  const hash = 'b'.repeat(64)
  const pages = createPdfPages({
    store: { get: async () => ({ bytes }) } as never,
    sync: { local: () => new Set([hash]), failed: () => new Set() } as never,
    changed: () => {},
    load: () => import('pdfjs-dist/legacy/build/pdf.mjs') as never,
  })
  const page = { background: { type: 'pdf', asset: hash, page: 0, box: [0, 0, 612, 792], rotate: 0, userUnit: 1 } }
  expect(pages.layer.links!(page)).toBeUndefined()
  const read = await vi.waitFor(() => {
    const r = pages.layer.links!(page)
    expect(r).toBeDefined()
    return r!
  })
  expect(read.pageCount).toBe(3)
  const counted = [97, 147, 197, 247, 297, 347].map((y) => pdfLinkHit({ box: [0, 0, 612, 792], rotate: 0, userUnit: 1, ...read, point: [100, y] })).filter(Boolean)
  expect(counted).toHaveLength(3)
  expect(pages.layer.links!(page)).toBe(read)
  pages.dispose()
})

describe('Writer PDF link tap', () => {
  const proto = HTMLCanvasElement.prototype
  const origRect = proto.getBoundingClientRect
  const origCtx = proto.getContext
  let canvas: HTMLCanvasElement
  let followed: LinkGoal[]
  // The link covers the page points x 100..300, y 100..140; the view is the page at scale 1.
  const read = { pageCount: 3, links: [{ rect: [100, 702, 300, 742], page: 2 }] }

  function make() {
    const r = createNote({ title: 't', existingTitles: [], background: 'plain', orientation: 'portrait', noteId: 'n', pageId: 'p', pageRev: 'r', metaRev: 'm', orderRev: 'o', now: '2026-12-01T00:00:00.000Z', editedBy: 'x' })
    if ('error' in r) throw new Error(r.error)
    Object.assign(r.note.pages[0]!, { width: 595, height: 842, background: { type: 'pdf', asset: 'a'.repeat(64), page: 0, box: [0, 0, 595, 842], rotate: 0, userUnit: 1 } })
    const w = new Writer(new History(r.note), { writeNote: async () => {}, close: () => {} } as never, () => defaultPen, () => {}, () => 'X')
    w.images = { watch() {}, pdf: { labels: { downloading: '', failed: '' }, paint() {}, state: () => 'ready', retry() {}, links: () => read } } as never
    w.onLink = (_p, l) => followed.push(l)
    w.attach(canvas)
    return w
  }
  const ev = (name: string, x: number, y: number, init: PointerEventInit = {}) =>
    canvas.dispatchEvent(new PointerEvent(name, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y, button: 0, buttons: name === 'pointerup' ? 0 : 1, ...init }))
  const press = (init: PointerEventInit = {}, to: [number, number] = [200, 120]) => {
    ev('pointerdown', 200, 120, init)
    if (to[0] !== 200 || to[1] !== 120) ev('pointermove', to[0], to[1], init)
    ev('pointerup', to[0], to[1], init)
  }
  const strokes = (w: Writer) => w.history.note.pages[0]!.elements.length

  beforeEach(() => {
    followed = []
    proto.getBoundingClientRect = () => ({ width: 595, height: 842, left: 0, top: 0, right: 595, bottom: 842, x: 0, y: 0, toJSON() {} }) as DOMRect
    proto.getContext = (() => new Proxy({}, { get: (_t, k) => (k === 'canvas' ? { width: 595, height: 842 } : () => (k === 'getTransform' ? { a: 1 } : undefined)) })) as never
    canvas = document.createElement('canvas')
    document.body.append(canvas)
  })
  afterEach(() => {
    proto.getBoundingClientRect = origRect
    proto.getContext = origCtx
    canvas.remove()
  })

  test('a click or finger tap follows and leaves no stroke or history entry', () => {
    const w = make()
    press()
    press({ pointerType: 'touch' })
    expect(followed).toEqual([{ page: 2 }, { page: 2 }])
    expect(strokes(w)).toBe(0)
    expect(w.history.undoDepth).toBe(0)
    expect(w.busy()).toBe(false)
  })

  test('a stylus or a drag draws and does not follow', () => {
    const w = make()
    press({ pointerType: 'pen' })
    press({ pointerType: 'touch' }, [230, 120])
    expect(followed).toEqual([])
    expect(strokes(w)).toBe(2)
  })

  test('other tools keep their tap; a read-only note follows with any of them but the laser', () => {
    const w = make()
    for (const t of ['lasso', 'eraser', 'laser'] as const) {
      w.setTool(t)
      press()
    }
    expect(followed).toEqual([])
    w.readOnly = true
    press()
    expect(followed).toEqual([])
    w.setTool('eraser')
    press()
    expect(followed).toEqual([{ page: 2 }])
  })

  test('a long press does not follow', () => {
    make()
    for (const [name, at] of [['pointerdown', 1000], ['pointerup', 1900]] as const) {
      const e = new PointerEvent(name, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch', clientX: 200, clientY: 120, button: 0 })
      Object.defineProperty(e, 'timeStamp', { value: at })
      canvas.dispatchEvent(e)
    }
    expect(followed).toEqual([])
  })

  test('a conflicted page follows with no blocked notice, and the eyedropper ends once', async () => {
    const w = make()
    let blocked = 0
    let picked = 0
    w.onBlocked = () => void blocked++
    w.onPickEnd = () => void picked++
    w.history.setLocked(['p'])
    const tools = ['pen', 'eraser', 'fill', 'sticky', 'text', 'pick'] as const
    for (const t of tools) {
      w.setTool(t)
      press()
      press({ pointerType: 'touch' })
    }
    expect(followed).toHaveLength(tools.length * 2)
    expect(blocked).toBe(0)
    await sleep(300) // a colour pick would end late
    expect(picked).toBe(2)
  })

  test('an answer tape over a link takes the tap', () => {
    const w = make()
    w.history.note.pages[0]!.elements.push({ id: 't1', type: 'stroke', tool: 'tape', color: '#FFEB3B', width: 20, usePressure: false, points: [[150, 120, 0.5, 0], [250, 120, 0.5, 10]] } as never)
    press()
    press({ pointerType: 'touch' })
    expect(followed).toEqual([])
    expect(strokes(w)).toBe(1)
  })

  test('a second finger cancels the follow', () => {
    make()
    ev('pointerdown', 200, 120, { pointerType: 'touch' })
    ev('pointerdown', 400, 400, { pointerType: 'touch', pointerId: 2 })
    ev('pointerup', 200, 120, { pointerType: 'touch' })
    ev('pointerup', 400, 400, { pointerType: 'touch', pointerId: 2 })
    expect(followed).toEqual([])
  })
})

// What the editor does with a followed link; which presses follow is judged above.
describe('NoteEditor PDF link', () => {
  const PC = '01926f3a-0000-7000-8000-0000000000b3'
  const URL_ = 'https://example.com/kkeujeok'
  let m: Mounted | undefined
  let stores: NoteStore[] = []
  let writer: Writer
  let went: number[]
  const origCtx = HTMLCanvasElement.prototype.getContext

  beforeEach(() => {
    clearSessionHistories()
    went = []
    HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: () => () => undefined, set: () => true })) as never
    const attach = Writer.prototype.attach
    vi.spyOn(Writer.prototype, 'attach').mockImplementation(function (this: Writer, c) {
      writer = this
      return attach.call(this, c)
    })
    vi.spyOn(Writer.prototype, 'goToPage').mockImplementation((i) => void went.push(i))
  })
  afterEach(async () => {
    m?.unmount()
    m = undefined
    await savesSettled()
    stores.forEach((s) => s.close())
    stores = []
    location.hash = ''
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    HTMLCanvasElement.prototype.getContext = origCtx
    await deleteNoteDatabase()
  })

  // Note pages PA, PB, PC show PDF pages 0, 1, 2.
  async function mount() {
    const note = mkNote({ pages: { [PA]: 'a1', [PB]: 'b1', [PC]: 'c1' } })
    note.pages.forEach((p, i) => Object.assign(p, { background: { type: 'pdf', asset: 'a'.repeat(64), page: i, box: [0, 0, 595, 842], rotate: 0, userUnit: 1 } }))
    const s = openNoteStore()
    await s.writeNote(note)
    s.close()
    m = mountUi(createElement(NoteEditor, { noteId: NID, openStore: () => (stores.push(openNoteStore()), stores.at(-1)!) }))
    await sleep(40)
    await sleep(40)
  }
  const follow = (link: PdfLinkTo, from = PA) => act(() => writer.onLink(from, link))
  const button = (text: string) => m!.qa<HTMLButtonElement>('button').find((b) => b.textContent === text)
  const click = (text: string) => act(() => void button(text)!.click())
  const says = (text: string) => m!.host.textContent!.includes(text)

  test('the tapped page: no jump, no snackbar', async () => {
    await mount()
    follow({ page: 0 })
    expect(went).toEqual([])
    expect(button('돌아가기')).toBeUndefined()
    expect(says('연결된 페이지가 이 노트에 없어요')).toBe(false)
  })

  test('a deleted target: stay and say so', async () => {
    await mount()
    writer.history.note.pages.splice(2, 1)
    follow({ page: 2 })
    expect(went).toEqual([])
    expect(says('연결된 페이지가 이 노트에 없어요')).toBe(true)
    expect(button('돌아가기')).toBeUndefined()
  })

  test('back finds the tapped page by id after it moved; deleted: nothing', async () => {
    await mount()
    follow({ page: 2 })
    expect(went).toEqual([2])
    const pages = writer.history.note.pages
    pages.splice(1, 0, ...pages.splice(0, 1))
    click('돌아가기')
    expect(went).toEqual([2, 1])
    follow({ page: 2 }, PA)
    pages.splice(pages.findIndex((p) => p.id === PA), 1)
    click('돌아가기')
    expect(went).toEqual([2, 1, 2]) // the second jump only: nothing for the deleted page
    expect(button('돌아가기')).toBeUndefined()
  })

  test('a web link shows its address; only a yes opens it; a failure is said', async () => {
    const tab = { opener: {} as unknown, location: { replace: vi.fn() }, close: vi.fn() }
    const open = vi.fn((): unknown => tab)
    vi.stubGlobal('open', open)
    await mount()
    follow({ uri: URL_ })
    expect(m!.q('[role="dialog"]')!.textContent).toContain(URL_)
    click('취소')
    expect(m!.q('[role="dialog"]')).toBeNull()
    expect(open).not.toHaveBeenCalled()

    follow({ uri: URL_ })
    await sleep(450) // the dialog ignores the click its own tap left behind
    click('열기')
    expect(tab.location.replace).toHaveBeenCalledWith(URL_)
    expect(tab.opener).toBeNull()
    expect(says('주소를 열 수 없어요')).toBe(false)

    open.mockReturnValue(null)
    follow({ uri: URL_ })
    await sleep(450)
    click('열기')
    expect(says('주소를 열 수 없어요')).toBe(true)
  })
})
