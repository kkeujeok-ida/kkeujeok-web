// spec rules export.range, export.fileName, export.plan (spec/export.md). Pure: the PDF builder draws this plan.
import { isPlainLayers } from '../model/layers'
import { linkLayout } from '../model/link'
import { brushAssetRefs, brushBlendName } from '../model/brushAdvanced'
import { isAssetHash } from '../model/imageRules'
import { effectivePaper, isCustomBackground, isValidSticky, isValidStroke, type Page, type Sticky } from '../model/note'
import { isPdfBackground, patternOf } from '../model/pdfRules'
import { round2 } from '../model/number'
import { trimTitle } from '../model/noteTitle'
import { cpLen, layoutText, normalizeRuns, textStyles } from '../model/textLayout'
import { selectionBounds, type El } from '../model/select'
import { highlighterOutline } from '../render/highlighterOutline'
import { pageBackground } from '../render/pageBackground'

export type RangeInput = { mode: 'all' | 'current' | 'custom'; text?: string; current: number; pageCount: number }
export type RangeError = 'emptyRange' | 'invalidFormat' | 'reversedRange' | 'outOfRange'

export function exportRange({ mode, text, current, pageCount }: RangeInput): { pages: number[] } | { error: RangeError } {
  if (mode === 'all') return { pages: Array.from({ length: pageCount }, (_, i) => i + 1) }
  if (mode === 'current') return { pages: [current] }
  const t = trimTitle(typeof text === 'string' ? text : '')
  if (t === '') return { error: 'emptyRange' }
  // \s of the spec is the trim set of note.title.
  const ws = '[\\t-\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]'
  const m = new RegExp(`^([0-9]+)(?:${ws}*-${ws}*([0-9]+))?$`).exec(t)
  if (!m) return { error: 'invalidFormat' }
  const a = BigInt(m[1]!), b = m[2] === undefined ? a : BigInt(m[2])
  if (a > b) return { error: 'reversedRange' }
  if (a < 1n || b > BigInt(pageCount)) return { error: 'outOfRange' }
  const pages: number[] = []
  for (let i = Number(a); i <= Number(b); i++) pages.push(i)
  return { pages }
}

const RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i
const BAD_CHARS = '\\/:*?"<>|'

export function exportFileName({ title }: { title: string }): { name: string } {
  let s = [...trimTitle(title)]
    .map((c) => {
      const n = c.codePointAt(0)!
      return BAD_CHARS.includes(c) || n <= 0x1f || n === 0x7f ? '_' : c
    })
    .join('')
  s = s.replace(/[. ]+$/, '')
  if (s === '') s = '이름 없는 노트'
  if (RESERVED.test(s.split('.')[0]!)) s = '_' + s
  return { name: s + '.pdf' }
}

export type PlanElement =
  | { id: string; kind: 'pen' | 'fountain'; color: string; polygons: 1 }
  | { id: string; kind: 'pencil'; color: string; polygons: 1; texture: 'alpha' }
  | { kind: 'raster'; width_px: number; height_px: number }
  | { id: string; kind: 'highlighter'; color: string; polygons: number; opacity: 0.4; blend: 'multiply' }
  | { id: string; kind: 'text'; x: number; y: number; width: number; height: number; rotation: number; lines: string[]; colors: string[] }
  | { id: string; kind: 'image'; x: number; y: number; width: number; height: number; rotation: number; asset: string; ext: string }
  | { id: string; kind: 'sticky'; x: number; y: number; width: number; height: number; color: string; elements: PlanElement[] }
export type PlanPage = {
  number: number; id: string; width: number; height: number; orientation: 'portrait' | 'landscape'; paper?: string
  background: string; pdf?: { asset: string; page: number }; custom?: { asset: string }; lines: number; dots: number; shapes: { min: number; max: number }; images: number
  omitted: string[]; elements: PlanElement[]
  /** Link underlines `[x1, y, x2]` (spec/export.md "Link underlines"); absent when none. */
  underlines?: [number, number, number][]
}
export type ExportPlan = { fileName: string; fonts: string[]; assets: string[]; pdfAssets?: string[]; pages: PlanPage[] }
export type PlanResult = ExportPlan | { error: RangeError } | { error: 'assetMissing'; assets: string[]; pdfAssets?: string[] }
export type PlanInput = {
  note: { meta: { title: string }; pages: ReadonlyArray<Record<string, any>> }
  range: Omit<RangeInput, 'pageCount'>
  localAssets: Iterable<string>
}

/** A page with an answer tape is exported as one raster (spec/export.md "Answer tape"). */
const RASTER_TOOLS = new Set(['tape', 'airbrush', 'marker', 'paintbrush', 'watercolor', 'crayon', 'charcoal', 'spray']) // the Epic 35 kinds too (brush-kinds.md)
// A custom tip or texture (brush-advanced.md "Effects on other rules") is a raster page too.
// A blend other than normal (the highlighter and the tape ignore `brush.blend`) too.
const customBrush = (e: Record<string, any>) => brushAssetRefs(e.brush).length > 0 || (e.tool !== 'highlighter' && brushBlendName(e.brush) !== 'normal')
// A page whose layers change the picture (hidden, translucent, blended) is one raster too: the composite is drawn once (spec/layers.md).
const layered = (p: { layers?: unknown }) => !isPlainLayers(p)
export const hasTape = (p: { elements: ReadonlyArray<Record<string, any>>; layers?: unknown }): boolean => layered(p) || p.elements.flatMap((e) => (isValidSticky(e) ? (e.elements as unknown as Record<string, any>[]) : [e])).some( // a sticky's strokes count like the page's
  (e) => e?.type === 'fill' || (e?.type === 'stroke' && (RASTER_TOOLS.has(e.tool) || customBrush(e))))

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const isWs = (c: string) => trimTitle(c) === ''

function visible(e: El, w: number, h: number): boolean {
  if (e.type === 'fill') return true // a fill is part of the page raster (fill.md); its box rule arrives with 35.10
  const b = selectionBounds([e])
  if (!b) return false
  let [x0, y0, x1, y1] = [b.left, b.top, b.right, b.bottom].map(round2) as [number, number, number, number]
  if (e.type === 'stroke') { const g = (e.width as number) / 2; x0 -= g; y0 -= g; x1 += g; y1 += g }
  return x1 > 0 && y1 > 0 && x0 < w && y0 < h
}

function textEntry(e: El, fonts: Set<string>): PlanElement {
  const L = layoutText(e)
  const text = typeof e.text === 'string' ? e.text : ''
  const cps = [...text]
  const lines = L.lines.map((l) => cps.slice(l.start, l.end).join('').replace(/ +$/, ''))
  const runs = normalizeRuns(Array.isArray(e.runs) ? e.runs : [], cpLen(text))
  const { bold } = textStyles(e)
  const colors: string[] = []
  cps.forEach((c, i) => {
    if (isWs(c)) return
    const r = runs.find((x) => x.start <= i && i < x.end)
    const color = r?.color !== undefined ? r.color : e.color !== undefined ? (e.color as string) : '#000000'
    if (!colors.includes(color)) colors.push(color)
    fonts.add(bold[i] ? 'Pretendard-SemiBold' : 'Pretendard-Regular')
  })
  return { id: e.id as string, kind: 'text', x: e.x as number, y: e.y as number, width: e.width as number, height: round2(L.height), rotation: (e.rotation as number) || 0, lines, colors }
}

/** `export.paper`: paper colors and pattern counts per page. */
export function exportPaper({ pages }: { pages: { background: unknown; paper?: unknown; width: number; height: number }[] }) {
  const custom = new Set<string>()
  const out = pages.map((p) => {
    if (isCustomBackground(p.background)) {
      const asset = (p.background as { asset: string }).asset
      custom.add(asset)
      const paper = effectivePaper(p.paper)
      return { background: 'custom', custom: { asset }, ...(paper !== 'white' && { paper: pageBackground('plain', 1, 1, paper).paper }), lines: 0, dots: 0 }
    }
    const name = patternOf(p.background)
    const bg = pageBackground(name, p.width, p.height, p.paper)
    return { background: name, paper: bg.paper, lineColor: bg.lineColor, dotColor: bg.dotColor, lines: bg.lines.length, dots: bg.dots.length }
  })
  return { pages: out, ...(custom.size && { customAssets: [...custom].sort() }) }
}

export function exportPlan({ note, range, localAssets }: PlanInput): PlanResult {
  const r = exportRange({ ...range, pageCount: note.pages.length })
  if ('error' in r) return r
  const fonts = new Set<string>(), assets = new Set<string>(), pdfAssets = new Set<string>(), pages: PlanPage[] = []
  for (const n of r.pages) {
    const p = note.pages[n - 1]!
    const bg = pageBackground(patternOf(p.background), p.width, p.height, p.paper)
    const elements: PlanElement[] = [], omitted: string[] = []
    // A PDF page has no paper and no background path: only the ink counts (the original page is the ground).
    const pdf = isPdfBackground(p.background) ? p.background : null
    const raster = hasTape(p as { elements: Record<string, any>[] })
    if (pdf && !raster) pdfAssets.add(pdf.asset)
    const custom = isCustomBackground(p.background) ? (p.background as { asset: string }).asset : null
    if (custom) assets.add(custom)
    const bare = !!pdf || !!custom // no paper, no pattern: the ground is the original page or the image
    const customPaper = !!custom && effectivePaper(p.paper) !== 'white' // a custom page has a paper fill only then
    let min = customPaper ? 1 : bare ? 0 : 1 + (bg.lines.length + bg.dots.length > 0 ? 1 : 0), max = customPaper ? 1 : bare ? 0 : 1 + bg.lines.length + bg.dots.length
    let images = 0
    // One element of the page or of a sticky: counted and listed in `out`.
    const add = (e: El, out: PlanElement[]) => {
      if (e.type === 'stroke') {
        const hl = e.tool === 'highlighter'
        const polys = hl ? highlighterOutline(e.width as number, e.points as number[][]).length : 1
        min += 1; max += polys
        out.push(hl
          ? { id: e.id as string, kind: 'highlighter', color: e.color as string, polygons: polys, opacity: 0.4, blend: 'multiply' }
          : e.tool === 'pencil'
            ? { id: e.id as string, kind: 'pencil', color: e.color as string, polygons: 1, texture: 'alpha' }
            : { id: e.id as string, kind: e.tool === 'fountain' ? 'fountain' : 'pen', color: e.color as string, polygons: 1 })
      } else if (e.type === 'text') {
        out.push(textEntry(e, fonts))
      } else if (e.type === 'image') {
        images++; assets.add(e.asset as string)
        out.push({ id: e.id as string, kind: 'image', x: e.x as number, y: e.y as number, width: e.width as number, height: e.height as number, rotation: (e.rotation as number) || 0, asset: e.asset as string, ext: e.ext as string })
      }
    }
    const stickies: Sticky[] = []
    for (const e of p.elements as El[]) {
      if (e.type === 'sticky' && !isValidSticky(e)) continue // not drawn, as on screen
      if (!visible(e, p.width, p.height)) { omitted.push(e.id as string); continue }
      if (raster) continue
      if (isValidSticky(e)) stickies.push(e)
      else add(e, elements)
    }
    const underlines = raster ? [] : linkLayout(p as unknown as Page).map((l) => l.line)
    min += underlines.length
    max += underlines.length
    // Stickies are above every other element (spec/sticky.md); none on a raster page, where the picture has them.
    for (const s of stickies) {
      min += 3; max += 3 // ground, band, edge
      const children: PlanElement[] = []
      // strokes and text boxes only; one wholly outside the note is left out
      for (const k of s.elements as unknown as El[]) if ((isValidStroke(k) || k.type === 'text') && visible(k, s.width, s.height)) add(k, children)
      elements.push({ id: s.id, kind: 'sticky', x: s.x, y: s.y, width: s.width, height: s.height, color: s.color, elements: children })
    }
    if (raster) {
      min = max = 0
      images = 1
      elements.length = 0
      elements.push({ kind: 'raster', width_px: Math.ceil(p.width * 2.5), height_px: Math.ceil(p.height * 2.5) })
    }
    pages.push({
      number: n, id: p.id, width: p.width, height: p.height, orientation: p.width > p.height ? 'landscape' : 'portrait',
      ...(pdf ? { background: 'pdf', ...(!raster && { pdf: { asset: pdf.asset, page: pdf.page } }) } : custom ? { background: 'custom', custom: { asset: custom }, ...(customPaper && { paper: bg.paper }) } : { paper: bg.paper, background: patternOf(p.background) }),
      lines: bare ? 0 : bg.lines.length, dots: bare ? 0 : bg.dots.length, shapes: { min, max }, images, omitted, elements,
      ...(underlines.length && { underlines }),
    })
  }
  const local = new Set(localAssets)
  const lost = (h: string) => !isAssetHash(h) || !local.has(h)
  const missing = [...assets, ...pdfAssets].filter(lost).sort(byCodeUnit)
  if (missing.length) {
    const lostPdf = [...pdfAssets].filter(lost).sort(byCodeUnit)
    return { error: 'assetMissing', assets: missing, ...(lostPdf.length && { pdfAssets: lostPdf }) }
  }
  return {
    fileName: exportFileName({ title: note.meta.title }).name,
    fonts: ['Pretendard-Regular', 'Pretendard-SemiBold'].filter((f) => fonts.has(f)),
    assets: [...assets].sort(byCodeUnit),
    ...(pdfAssets.size && { pdfAssets: [...pdfAssets].sort(byCodeUnit) }),
    pages,
  }
}
