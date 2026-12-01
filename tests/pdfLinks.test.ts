// @vitest-environment jsdom
// PDF links (spec pdf.md "Following a link"): what pdf.js reads from test/pdf/links.pdf, and which presses follow one.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { defaultPen } from '../src/model/pen'
import { type PdfLinkTo, pdfLinkHit } from '../src/model/pdfRules'
import { History } from '../src/ops/history'
import { createNote } from '../src/ops/ops'
import { readPdfLinks } from '../src/render/pdfPages'
import { Writer } from '../src/ui/library/writer'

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

describe('Writer PDF link tap', () => {
  const proto = HTMLCanvasElement.prototype
  const origRect = proto.getBoundingClientRect
  const origCtx = proto.getContext
  let canvas: HTMLCanvasElement
  let followed: PdfLinkTo[]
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

  test('a second finger cancels the follow', () => {
    make()
    ev('pointerdown', 200, 120, { pointerType: 'touch' })
    ev('pointerdown', 400, 400, { pointerType: 'touch', pointerId: 2 })
    ev('pointerup', 200, 120, { pointerType: 'touch' })
    ev('pointerup', 400, 400, { pointerType: 'touch', pointerId: 2 })
    expect(followed).toEqual([])
  })
})
