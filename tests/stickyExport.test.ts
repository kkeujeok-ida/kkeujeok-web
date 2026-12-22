// Sticky notes in a PDF export and a thumbnail (spec/export.md "Sticky notes").
import { readFileSync } from 'node:fs'
import { PDFDocument, PDFRawStream, decodePDFRawStream } from 'pdf-lib'
import { expect, test } from 'vitest'
import { renderThumbnail } from '../src/drive/thumbnail'
import { exportPlan } from '../src/export/exportRules'
import { buildPdf } from '../src/export/pdfExport'

const font = (n: string) => new Uint8Array(readFileSync(new URL(`../public/fonts/Pretendard-${n}.ttf`, import.meta.url)))
const fonts = async () => ({ regular: font('Regular'), semibold: font('SemiBold') })
const stroke = (id: string, tool = 'pen', x = 10) => ({
  id, type: 'stroke', tool, color: '#ff0000', width: 4, usePressure: false, points: [[x, 30, 0.5, 0], [x + 50, 60, 0.5, 10]],
})
const text = { id: 't', type: 'text', x: 10, y: 80, width: 100, text: '메모', size: 16, color: '#112233' }
const sticky = (elements: unknown[]) => ({ id: 's', type: 'sticky', x: 100, y: 100, width: 160, height: 160, color: '#fff3a6', elements })
const page = (elements: unknown[]) => ({ id: 'p', width: 595, height: 842, background: 'plain', elements })
const noteOf = (elements: unknown[]) => ({ meta: { title: 'n' }, pages: [page(elements)] }) as never
const withNote = noteOf([sticky([stroke('c'), stroke('h', 'highlighter'), text, stroke('out', 'pen', 500)]), stroke('a')])
const without = noteOf([stroke('a')])
const plan = (note: never) => {
  const r = exportPlan({ note, range: { mode: 'all', current: 1 }, localAssets: [] })
  if ('error' in r) throw new Error(r.error)
  return r
}
const content = async (note: never, stickies?: boolean) => {
  const r = await buildPdf({ note, range: { mode: 'all', current: 1 }, assets: { get: async () => null }, fonts, stickies })
  if (!r.ok) throw new Error(r.error)
  const doc = await PDFDocument.load(new Uint8Array(await r.blob.arrayBuffer()))
  return [...doc.context.enumerateIndirectObjects()]
    .filter(([, o]) => o instanceof PDFRawStream)
    .map(([, o]) => Buffer.from(decodePDFRawStream(o as PDFRawStream).decode()).toString('latin1'))
    .find((s) => / re\n/.test(s))! // the page content
}

test('the plan puts a sticky and its children above the page elements', () => {
  const p = plan(withNote)
  expect(p.pages[0]!.elements.map((e) => e.kind)).toEqual(['pen', 'sticky'])
  const s = p.pages[0]!.elements[1] as { elements: { kind: string }[] }
  expect(s.elements.map((e) => e.kind)).toEqual(['pen', 'highlighter', 'text']) // the one outside the note is left out
  expect(p.fonts).toEqual(['Pretendard-Regular'])
  expect(p.pages[0]!.shapes.min).toBe(plan(without).pages[0]!.shapes.min + 5)
})

test('on: drawn and clipped; off: the same page as a note without it', async () => {
  const on = await content(withNote)
  expect(on).toContain('100 100 160 160 re')
  expect(on).toContain('1 0 0 1 100 100 cm')
  const off = await content(withNote, false)
  expect(off).not.toContain('160 160 re')
  const bare = await content(without)
  const names = (s: string) => s.replace(/\/[A-Za-z]+-\d+/g, '/X') // resource keys are random
  expect(names(off)).toBe(names(bare))
})

test('link underlines are drawn after the elements and below a sticky (spec link.md)', async () => {
  const s = await content(noteOf([sticky([]), { ...stroke('a'), link: { id: 'l', url: 'https://example.com' } }]))
  const line = s.search(/(\S+) m\n\S+ \1 l\nS\n/)
  expect(line).toBeGreaterThan(0)
  expect(s.indexOf('100 100 160 160 re')).toBeGreaterThan(line)
})

test('a raster tool inside a sticky makes the page raster; off keeps it vector and out of the picture', async () => {
  const note = noteOf([sticky([stroke('tape', 'tape')]), stroke('a')])
  expect(plan(note).pages[0]!.elements.map((e) => e.kind)).toEqual(['raster'])
  const r = await buildPdf({
    note, range: { mode: 'all', current: 1 }, assets: { get: async () => null }, fonts, stickies: false,
    rasterPage: async () => { throw new Error('no raster without the sticky') },
  })
  expect(r.ok).toBe(true)
})

test('a thumbnail draws the sticky', async () => {
  const fills: string[] = []
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (t, k: string) => (k === 'fillRect' ? () => fills.push(t.fillStyle as string) : k in t ? t[k] : () => ({ a: 1 })),
  })
  const g = globalThis as { OffscreenCanvas?: unknown }
  const orig = g.OffscreenCanvas
  g.OffscreenCanvas = class {
    getContext = () => ctx
    convertToBlob = async () => new Blob([new Uint8Array([1])])
  }
  try {
    expect(await renderThumbnail(page([sticky([])]) as never, 100, 141)).not.toBeNull()
    expect(fills).toContain('#fff3a6')
  } finally {
    g.OffscreenCanvas = orig
  }
})
