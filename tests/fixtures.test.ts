// Runs every fixture in the root repo's test/ folder (read unchanged from the
// sibling path) against this client's implementation of the rule.
import { penIcon } from '../src/model/penGlyph'
import { canDisable, enabledPens, readOffList, setToolOff, toolSlots } from '../src/model/toolVisibility'
import { JSDOM } from 'jsdom'
import { parseToolIcon, validateToolIcon } from '../src/model/toolIcon'
import { marketIconpack, userIconAdd, userIconAssign, userIconChoices } from '../src/model/userIcon'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, test } from 'vitest'
import { gzipSync } from 'node:zlib'
import { decodeKkj, encodeKkj } from '../src/model/kkjCodec'
import { CANVAS_DEFAULT_NAME, normalizeTitle } from '../src/model/noteTitle'
import { SUPPORTED_FORMAT_VERSION, type Note, type Page } from '../src/model/note'
import { round2 } from '../src/model/number'
import { toolStep, type ToolEvent, type ToolState } from '../src/model/toolRules'
import { PEN_DEFAULTS, PEN_PALETTE, PEN_WIDTH, colorNameKey, defaultPenSlots, paletteFamily, switchKind, type Pen, type PenTool } from '../src/model/pen'
import { resources } from '../src/i18n'
import { drawPressure, radiusFactor } from '../src/model/pressureCurve'
import { advancedParams, brushAssetAccept, brushAssetAlpha, brushBlend, brushPackageBuild, brushPackageCheck, brushReferenced, stabilizePoints } from '../src/model/brushAdvanced'
import { advancedStamps } from '../src/render/advancedStamps'
import { brushAlpha, brushLegacyTilt, brushResolve } from '../src/model/brush'
import { type CurveEditOp, curveEdit, curveEval, curveToPoints, opacityPressureCurve } from '../src/model/curve'
import { fillPick, fillRegion } from '../src/model/fillRegion'
import { gesturesAssign, gesturesTwoFinger, gesturesAxis, gesturesDoubleTap, gesturesResolve, gesturesValue } from '../src/model/gestures'
import { smoothPoints } from '../src/model/smooth'
import { settingsActiveSection, settingsSearch, settingsSections, type ActiveInput } from '../src/model/settingsLayout'
import { holdResize, recognizeShape, recognizeTilted, shapeCorners, shapeFromDrag, shapeOutline, shapePoints, shapeResize, shapeRotate, type Shape } from '../src/model/shape'
import { lineSnapEnd, straightenActive, type StraightenInput } from '../src/model/straighten'
import { highlighterOutline } from '../src/render/highlighterOutline'
import { applyLayerOp, composite, normalizePage } from '../src/model/layers'
import { linkHit, linkLayout, linkUrl } from '../src/model/link'
import { History } from '../src/ops/history'
import { type Ctx, type Op, applyOp, createCanvas, createNote } from '../src/ops/ops'
import { canvasExportSize, canvasMode, canvasPresetLabel, canvasSize } from '../src/model/canvasRules'
import { pageOutOfBounds } from '../src/model/pageBounds'
import { selectLasso, selectRect, selectTap, type El, type P } from '../src/model/select'
import { splitApply, splitRead, type SplitOp, type SplitState } from '../src/model/penSplit'
import { toolbarOptions } from '../src/storage/toolbarOptions'
import { dockAtPointer } from '../src/ui/library/toolbarDock'
import { placeBubble } from '../src/ui/library/bubblePlace'
import { driveAssetsFolderRule, driveTrashbinFolderRule } from '../src/drive/duplicates'
import { assetState, imageAccept, imageInitialSize, imageUploadPlan, referencedAssets } from '../src/model/imageRules'
import { customAccept, userCoverAsset } from '../src/model/customRules'
import { pdfImport, pdfLinkHit, pdfLinkTarget, pdfPageBox, pdfPageDisplay, pdfPageMatrix, pdfPagePoint, type PdfImportIn } from '../src/model/pdfRules'
import { invertBackground, invertColor, invertHighlighter, invertInk, invertLayers, invertPaper } from '../src/model/invert'
import { layoutText, type LineBox } from '../src/model/textLayout'
import { liveFreeze, snapScale } from '../src/render/pagePainter'
import { pageBackground } from '../src/render/pageBackground'
import { strokeOutline, strokeOutlineFor } from '../src/render/strokeOutline'
import { STAMP_KINDS, pencilDensity, pencilStamps, pencilStampsV2, type PencilStampV2 } from '../src/render/pencilTexture'
import { effectiveView, migrateView, type PageViewMode } from '../src/storage/viewMode'
import { layoutSlots, pageSnap } from '../src/render/viewLayout'
import { hasUnsentRule } from '../src/sync/hasUnsent'
import { checkLogEntry } from '../src/sync/syncLogEntry'
import { driveDuplicatesRule } from '../src/drive/duplicates'
import type { Conflict, Sidecar } from '../src/sync/merge'
import { merge, mergeRequeue, type MergeCtx } from '../src/sync/merge'
import { resolveConflict } from '../src/ops/resolveConflict'
import { errorClassRule } from '../src/sync/errorClass'
import { backoffRule, staleHeadRule, stateMachineRule, uploadKindRule, verifyPlanRule } from '../src/sync/syncRules'
import { driveFileNameRule, driveRemoteTitleRule, listSummaryRule } from '../src/drive/noteSummary'
import { exportFileName, exportPaper, exportPlan, exportRange } from '../src/export/exportRules'
import { puckArc, puckHit, puckValue } from '../src/model/puck'
import { restoreNote, restorePage } from '../src/ops/restore'
import { keepForeverRule, versionListRule } from '../src/sync/versionList'
import { libraryCreateFolder, libraryFolderName, libraryMoveFolder, libraryMoveNote, libraryNormalize, librarySearch, librarySort, libraryRenameFolder, librarySetFolderColor, libraryRenameNote, librarySetCover, libraryCoverResolve, libraryTree, trashFolderRule, trashNoteRule, trashRestoreRule, trashPurgeRule, trashEmptyRule, trashListRule, trashAccessRule, trashRemoteRule } from '../src/library/libraryRules'

import { marketBrush, marketDiary, marketImage, marketText } from '../src/market/validation'
import { marketChoices, marketRecord, marketRecordDuplicates } from '../src/model/marketRecord'

// `tolerance` is the fixture file's top-level value, copied onto each case.
type Case = { name: string; input: unknown; expected: unknown; tolerance?: number }

// Every [r,g,b] channel within `tol`; the other fields (e.g. `corrected`) exactly.
function near(got: object, expected: unknown, tol = 0) {
  const g = got as Record<string, unknown>, e = expected as Record<string, unknown>
  expect(Object.keys(g).sort()).toEqual(Object.keys(e).sort())
  for (const k of Object.keys(e)) {
    if (Array.isArray(e[k])) (e[k] as number[]).forEach((v, i) => expect(Math.abs((g[k] as number[])[i]! - v)).toBeLessThanOrEqual(tol))
    else expect(g[k]).toEqual(e[k])
  }
}

// encodeKkj always writes the supported version, so a version 1 fixture reads back as 2 (note-format.md).
const written = (e: unknown) => ({ note: { ...(e as { note: object }).note, formatVersion: SUPPORTED_FORMAT_VERSION } })

async function noteFormatVersion({ input, expected }: Case) {
  const i = input as { json?: unknown; text?: string; gzipBase64?: string }
  const bytes =
    i.gzipBase64 !== undefined
      ? Buffer.from(i.gzipBase64, 'base64')
      : gzipSync(Buffer.from(i.text ?? JSON.stringify(i.json), 'utf8'))
  expect(await decodeKkj(new Uint8Array(bytes))).toEqual(expected)
}

function outlineCase(
  build: (w: number, u: boolean, p: number[][]) => number[][],
  input: unknown,
  expected: unknown,
  tolerance: number | undefined,
) {
  const i = input as { width: number; usePressure: boolean; points: number[][] }
  const want = (expected as { polygon: number[][] }).polygon
  const got = build(i.width, i.usePressure, i.points)
  expect(got).toHaveLength(want.length)
  expect(typeof tolerance, 'fixture has no tolerance').toBe('number')
  for (const [k, p] of got.entries()) {
    for (const axis of [0, 1]) {
      // 2-decimal outputs: an exact 0.02 step shows up as 0.020000000000000018.
      expect(Math.abs(p[axis]! - want[k]![axis]!)).toBeLessThanOrEqual(tolerance! + 1e-9)
    }
  }
}

function penKinds({ input, expected }: Case) {
  const tool = (input as { tool: PenTool }).tool
  const pal = PEN_PALETTE[paletteFamily(tool)]
  expect({
    columns: pal.columns,
    rows: pal.rows,
    colors: pal.colors.map((color) => ({ color, ko: resources.ko[colorNameKey(color)], en: resources.en[colorNameKey(color)] })),
    width: { ...PEN_WIDTH[tool], default: PEN_DEFAULTS[tool].width, step: 0.1 },
    usePressureDefault: PEN_DEFAULTS[tool].usePressure,
  }).toEqual(expected)
}

// Numbers within `tol` at any depth; everything else exactly.
function deepNear(got: unknown, want: unknown, tol: number): void {
  if (typeof want === 'number') return void expect(Math.abs((got as number) - want)).toBeLessThanOrEqual(tol)
  if (Array.isArray(want)) {
    expect((got as unknown[]).length).toBe(want.length)
    return want.forEach((w, i) => deepNear((got as unknown[])[i], w, tol))
  }
  if (want && typeof want === 'object') {
    expect(Object.keys(got as object).sort()).toEqual(Object.keys(want).sort())
    return Object.entries(want).forEach(([k, w]) => deepNear((got as Record<string, unknown>)[k], w, tol))
  }
  expect(got).toEqual(want)
}

// Rule id -> how to judge one case. A new spec rule adds one line here.
const runners: Record<string, (c: Case) => void | Promise<void>> = {
  'number.round2': ({ input, expected }) => {
    // Number(x) would turn null into 0 and let NaN pass against NaN.
    if (typeof input !== 'number' || typeof expected !== 'number') {
      throw new Error('"input" and "expected" must be JSON numbers')
    }
    const out = round2(input)
    expect(Object.is(out, -0), 'output is negative zero').toBe(false)
    expect(out).toBe(expected)
  },
  'pen.splitRead': ({ input, expected }) => expect(splitRead(input as Parameters<typeof splitRead>[0])).toEqual(expected),
  'pen.splitOps': ({ input, expected }) => {
    const i = input as { state: SplitState; op: SplitOp }
    expect({ state: splitApply(i.state, i.op) }).toEqual(expected)
  },
  'toolbar.options': ({ input, expected }) => expect(toolbarOptions(input as { stored?: unknown })).toEqual(expected),
  'pageview.layout': ({ input, expected }) => {
    const i = input as { sizes: { w: number; h: number }[]; pagination: PageViewMode['pagination']; direction: PageViewMode['direction']; pages: 1 | 2; screen?: { w: number; h: number } }
    const m = effectiveView({ pagination: i.pagination, direction: i.direction, pages: i.pages }, i.screen)
    const d = layoutSlots(i.sizes.map((s) => ({ width: s.w, height: s.h })), m)
    expect({
      pages: m.pages,
      rects: d.list.map((l) => ({ x: l.x, y: l.y, w: i.sizes[l.index]!.w, h: i.sizes[l.index]!.h })),
      units: d.units.map((u) => ({ first: u.first, last: u.last, x: u.x, y: u.y, w: u.w, h: u.h })),
      w: d.w,
      h: d.h,
    }).toEqual(expected)
  },
  'pageview.snap': ({ input, expected }) => {
    const i = input as { units: { start: number; size: number }[]; viewport: number; offset: number; velocity: number; current: number }
    expect(pageSnap(i.units, i.viewport, i.offset, i.velocity, i.current)).toEqual(expected)
  },
  'pageview.migrate': ({ input, expected }) => {
    const i = input as { old: unknown; new: unknown }
    expect(migrateView(i.old, i.new)).toEqual(expected)
  },
  'pen.defaultSlots': ({ expected }) => {
    expect({ slots: defaultPenSlots }).toEqual(expected)
  },
  'note.roundTrip': async ({ input, expected }) => {
    const r = await decodeKkj(await encodeKkj((input as { note: Note }).note))
    expect(r.result).toBe('ok')
    expect({ note: r.note }).toEqual(written(expected))
  },
  'note.unknownFields': async ({ input, expected }) => {
    const r = await decodeKkj(await encodeKkj((input as { note: Note }).note))
    expect(r.result).toBe('ok')
    expect({ note: r.note }).toEqual(written(expected))
  },
  'note.sticky': async ({ input, expected }) => {
    const r = await decodeKkj(await encodeKkj((input as { note: Note }).note))
    expect(r.result).toBe('ok')
    expect({ note: r.note }).toEqual(written(expected))
  },
  'ops.sticky': (c) => ('steps' in (c.input as object) ? historyRunner(c) : opRunner(c)),
  'note.formatVersion': noteFormatVersion,
  'note.layers': noteFormatVersion,
  'layers.normalize': ({ input, expected }) => void expect({ page: normalizePage((input as { page: Page }).page) }).toEqual(expected),
  'layers.composite': ({ input, expected }) => void expect(composite((input as { page: Page }).page)).toEqual(expected),
  'layers.ops': ({ input, expected }) => {
    const i = input as { page: Page; op: Op; ctx: Ctx }
    expect(applyLayerOp(i.page, i.op, i.ctx)).toEqual(expected)
  },
  'note.penKinds': noteFormatVersion,
  'note.brush': noteFormatVersion,
  'brush.curve': ({ input, expected, tolerance }) => {
    const i = input as { fn: 'eval' | 'convert' | 'resolve'; curve?: unknown; x?: number; brush?: unknown }
    const got = i.fn === 'eval' ? { y: curveEval(i.curve, i.x!) } : i.fn === 'convert' ? { points: curveToPoints(i.curve) } : { opacityPressureCurve: opacityPressureCurve(i.brush) }
    const deep = (g: unknown, e: unknown): void =>
      typeof e === 'number' ? expect(Math.abs((g as number) - e)).toBeLessThanOrEqual((tolerance ?? 0) + 1e-9) : Array.isArray(e) ? (expect((g as unknown[]).length).toBe(e.length), e.forEach((v, k) => deep((g as unknown[])[k], v))) : e && typeof e === 'object' ? Object.keys(e).forEach((k) => deep((g as Record<string, unknown>)[k], (e as Record<string, unknown>)[k])) : expect(g).toEqual(e)
    deep(got, expected)
  },
  'brush.curveEdit': ({ input, expected, tolerance }) => {
    const i = input as { points: number[][]; op: CurveEditOp }
    const got = curveEdit(i.points, i.op)
    const want = (expected as { points: number[][] }).points
    expect(got.length).toBe(want.length)
    got.forEach((q, k) => q.forEach((v, j) => expect(Math.abs(v - want[k]![j]!)).toBeLessThanOrEqual((tolerance ?? 0) + 1e-9)))
  },
  'brush.resolve': ({ input, expected }) => {
    const i = input as { tool: string; brush?: unknown }
    expect({ params: brushResolve(i.tool, i.brush) }).toEqual(expected)
  },
  'note.title': ({ input, expected }) => {
    const i = input as { title: string; existingTitles: string[] }
    const t = normalizeTitle(i.title, i.existingTitles)
    expect(t === null ? { ok: false, reason: 'tooLong' } : { ok: true, title: t }).toEqual(expected)
  },
  'canvas.kind': ({ input, expected }) => {
    const n = (input as { note: Note }).note
    expect({ kind: n.meta.kind ?? 'note', mode: canvasMode(n) }).toEqual(expected)
  },
  'canvas.size': ({ input, expected }) => {
    const i = input as { width: unknown; height: unknown }
    expect(canvasSize(i.width, i.height)).toEqual(expected)
  },
  'canvas.exportSize': ({ input, expected }) => {
    const i = input as { width: number; height: number; scale: unknown; background: unknown }
    expect(canvasExportSize(i.width, i.height, i.scale, i.background)).toEqual(expected)
  },
  'canvas.create': ({ input, expected }) => {
    expect(createCanvas(input as Parameters<typeof createCanvas>[0])).toEqual(expected)
  },
  'canvas.newName': ({ input, expected }) => {
    const i = input as { fn: string; width: number; height: number; title: string; existingTitles: string[] }
    expect(i.fn === 'presetLabel' ? canvasPresetLabel(i.width, i.height) : normalizeTitle(i.title, i.existingTitles, CANVAS_DEFAULT_NAME)).toEqual(expected)
  },
  'tools.fillEyedropper': ({ input, expected }) => {
    const i = input as { state: ToolState; event: ToolEvent }
    expect(toolStep(i.state, i.event)).toEqual(expected)
  },
  'canvas.ops': opRunner,
  'ops.createNote': ({ input, expected }) => {
    expect(createNote(input as Parameters<typeof createNote>[0])).toEqual(expected)
  },
  'ops.addStroke': opRunner,
  'ops.removeStroke': opRunner,
  'ops.move': opRunner,
  'ops.scale': opRunner,
  'ops.rotate': opRunner,
  'ops.reshapeStroke': opRunner,
  'ops.setStrokeColor': opRunner,
  'ops.setLink': opRunner,
  'ops.link': opRunner,
  'ops.setStrokeWidth': opRunner,
  'ops.delete': opRunner,
  'ops.paste': opRunner,
  'ops.createTextBox': opRunner,
  'ops.editText': opRunner,
  'ops.setTextBoxWidth': opRunner,
  'ops.textBox': opRunner,
  'ops.image': opRunner,
  'ops.insertImage': opRunner,
  'ops.addPage': opRunner,
  'ops.deletePage': opRunner,
  'ops.insertPages': opRunner,
  'ops.duplicatePage': opRunner,
  'ops.movePages': opRunner,
  'ops.setPageOrder': opRunner,
  'ops.setPageBackground': opRunner,
  'ops.setPageOrientation': opRunner,
  'pdf.pageOps': opRunner,
  'pdf.pageBox': ({ input, expected }) => void expect(pdfPageBox(input as Parameters<typeof pdfPageBox>[0])).toEqual(expected),
  'pdf.import': ({ input, expected }) => void expect(pdfImport(input as PdfImportIn)).toEqual(expected),
  'pdf.pageDisplay': ({ input, expected }) => void expect(pdfPageDisplay(input as Parameters<typeof pdfPageDisplay>[0])).toEqual(expected),
  'link.url': ({ input, expected }) => {
    const url = linkUrl((input as { text: string }).text)
    expect(url === null ? { error: 'invalidLink' } : { url }).toEqual(expected)
  },
  'link.layout': ({ input, expected }) => void expect({ links: linkLayout((input as { page: Page }).page) }).toEqual(expected),
  'link.hit': ({ input, expected }) => {
    const i = input as { page: Page; point: [number, number] }
    expect({ link: linkHit(i.page, ...i.point) }).toEqual(expected)
  },
  'pdf.linkHit': ({ input, expected }) => void expect({ link: pdfLinkHit(input as Parameters<typeof pdfLinkHit>[0]) }).toEqual(expected),
  'pdf.linkTarget': ({ input, expected }) => {
    const i = input as { pages: { background?: unknown }[]; from: number; page: number }
    expect({ index: pdfLinkTarget(i.pages, i.from, i.page) }).toEqual(expected)
  },
  'pdf.pageMatrix': ({ input, expected }) => {
    const i = input as { box: number[]; rotate: number; userUnit: number; point: number[] }
    expect({ point: pdfPageMatrix(i.box, i.rotate, i.userUnit, i.point) }).toEqual(expected)
    // The inverse of the answer gives the input point back.
    expect(pdfPagePoint(i.box, i.rotate, i.userUnit, (expected as { point: number[] }).point)).toEqual(i.point)
  },
  'select.image': ({ input, expected }) => {
    const i = input as { fn: 'lasso' | 'tap' | 'rect'; elements: El[]; polygon?: P[]; point?: P; tolerance?: number; rect?: [number, number, number, number] }
    const got = i.fn === 'lasso' ? selectLasso(i.elements, i.polygon!) : i.fn === 'tap' ? selectTap(i.elements, i.point!, i.tolerance) : selectRect(i.elements, i.rect!)
    expect(got).toEqual(expected)
  },
  'drive.assetsFolder': ({ input, expected }) => void expect(driveAssetsFolderRule(input as Parameters<typeof driveAssetsFolderRule>[0])).toEqual(expected),
  'image.accept': ({ input, expected }) => {
    const i = input as { head: string; size: number }
    expect(imageAccept(i.head, i.size)).toEqual(expected)
  },
  'image.initialSize': ({ input, expected }) => {
    const i = input as { pxWidth: number; pxHeight: number; pageWidth: number; pageHeight: number }
    expect(imageInitialSize(i.pxWidth, i.pxHeight, i.pageWidth, i.pageHeight)).toEqual(expected)
  },
  'custom.accept': ({ input, expected }) => void expect(customAccept(input as Parameters<typeof customAccept>[0])).toEqual(expected),
  'custom.coverId': ({ input, expected }) => {
    const asset = userCoverAsset((input as { coverId?: unknown }).coverId)
    expect(asset ? { kind: 'user', asset } : { kind: 'none' }).toEqual(expected)
  },
  'custom.referencedAssets': ({ input, expected }) => void expect(referencedAssets((input as { note: Note }).note)).toEqual(expected),
  'image.referencedAssets': ({ input, expected }) => void expect(referencedAssets((input as { note: Note }).note)).toEqual(expected),
  'image.uploadPlan': ({ input, expected }) => {
    const i = input as { referenced: string[]; confirmed: string[]; onDevice: string[] }
    expect(imageUploadPlan(i.referenced, i.confirmed, i.onDevice)).toEqual(expected)
  },
  'image.assetState': ({ input, expected }) => {
    const i = input as { asset: unknown; local: string[]; failed: string[] }
    expect({ state: assetState(i.asset, i.local, i.failed) }).toEqual(expected)
  },
  'image.unknownFields': async ({ input, expected }) => {
    const i = input as { note: Note; op?: Op; ctx?: Ctx }
    if (!i.op) {
      const r = await decodeKkj(await encodeKkj(i.note))
      expect(r.result).toBe('ok')
      expect({ note: r.note }).toEqual(written(expected))
      return
    }
    const r = applyOp(i.note, i.op, i.ctx!)
    expect({ note: 'note' in r ? r.note : undefined }).toEqual(expected)
  },
  'text.unknownFields': async ({ input, expected }) => {
    const i = input as { note: Note; op?: Op; ctx?: Ctx }
    if (!i.op) {
      const r = await decodeKkj(await encodeKkj(i.note))
      expect(r.result).toBe('ok')
      expect({ note: r.note }).toEqual(written(expected))
      return
    }
    const r = applyOp(i.note, i.op, i.ctx!)
    expect({ note: 'note' in r ? r.note : undefined }).toEqual(expected)
  },
  'text.layout': ({ input, expected, tolerance }) => {
    const l = layoutText((input as { element: Record<string, unknown> }).element)
    const e = expected as { height: number; lines: LineBox[] }
    const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tolerance! + 1e-9)
    near(l.height, e.height)
    expect(l.lines).toHaveLength(e.lines.length)
    e.lines.forEach((x, k) => {
      const y = l.lines[k]!
      expect([y.start, y.end]).toEqual([x.start, x.end])
      near(y.width, x.width); near(y.top, x.top); near(y.baseline, x.baseline); near(y.height, x.height)
    })
  },
  'select.textBox': ({ input, expected }) => {
    const i = input as { fn: 'lasso' | 'tap' | 'rect'; elements: El[]; polygon?: P[]; point?: P; tolerance?: number; rect?: [number, number, number, number] }
    const got = i.fn === 'lasso' ? selectLasso(i.elements, i.polygon!) : i.fn === 'tap' ? selectTap(i.elements, i.point!, i.tolerance) : selectRect(i.elements, i.rect!)
    expect(got).toEqual(expected)
  },
  'ops.undoRedo': historyRunner,
  'ops.eraseHistory': historyRunner,
  'ops.eraseStrokes': opRunner,
  'ops.erasePartial': opRunner,
  'stroke.outline.pen': ({ input, expected, tolerance }) => outlineCase(strokeOutline, input, expected, tolerance),
  'stroke.outline.fountain': ({ input, expected, tolerance }) =>
    outlineCase((w, u, p) => strokeOutlineFor('fountain', w, u, p), input, expected, tolerance),
  'stroke.outline.pencil': ({ input, expected, tolerance }) =>
    outlineCase((w, u, p) => strokeOutlineFor('pencil', w, u, p), input, expected, tolerance),
  'stroke.outline.tape': ({ input, expected, tolerance }) =>
    outlineCase((w, u, p) => strokeOutlineFor('tape', w, u, p), input, expected, tolerance),
  'stroke.texture.pencil': ({ input, expected, tolerance }) => {
    const i = input as { fn: string; q: number }
    const e = expected as { density: number; threshold: number }
    if (i.fn !== 'density') throw new Error(`unknown fn ${i.fn}`)
    const d = pencilDensity(i.q)
    expect(d.threshold).toBe(e.threshold)
    expect(Math.abs(d.density - e.density)).toBeLessThanOrEqual(tolerance! + 1e-9)
  },
  'stroke.texture.pencilStamps': ({ input, expected, tolerance }) => {
    const i = input as { id: string; width: number; usePressure: boolean; points: number[][]; opacity?: number }
    const want = (expected as { stamps: Record<string, number>[] }).stamps
    const got = pencilStamps(i)
    expect(got).toHaveLength(want.length)
    for (const [k, w] of want.entries()) {
      for (const f of ['x', 'y', 'size', 'angle'] as const) expect(Math.abs(got[k]![f] - w[f]!), `${k} ${f}`).toBeLessThanOrEqual(tolerance! + 1e-9)
      expect(Math.abs(got[k]!.alpha - w.alpha!), `${k} alpha`).toBeLessThanOrEqual(0.01 + 1e-9)
    }
  },
  'brush.kinds.params': ({ input, expected }) => {
    const tool = (input as { tool: PenTool }).tool
    const k = STAMP_KINDS[tool]
    expect({
      tool,
      engine: k ? 'stamps' : 'band',
      width: { ...PEN_WIDTH[tool], default: PEN_DEFAULTS[tool].width, step: 0.1 },
      usePressureDefault: PEN_DEFAULTS[tool].usePressure,
      opacityDefault: brushResolve(tool, undefined).opacity,
      palette: paletteFamily(tool),
      tip: k?.tip ?? null,
      variants: k?.v ?? null,
    }).toEqual(expected)
  },
  'brush.advanced.params': ({ input, expected }) => {
    const i = input as { tool: string; brush?: unknown }
    expect(advancedParams(i.tool, i.brush)).toEqual(expected)
  },
  'brush.advanced.stamps': (c) => {
    // the compared lists are the `stamps` of the outputs
    const wrap = (m: Record<string, unknown>) => advancedStamps(m as never).stamps
    const i = c.input as { fn?: string; short: Record<string, unknown>; long: Record<string, unknown> }
    const same = (g: PencilStampV2, w: PencilStampV2, tol: number) =>
      g.variant === w.variant && (['x', 'y', 'size', 'angle'] as const).every((f) => Math.abs(g[f] - w[f]) <= tol) && Math.abs(g.alpha - w.alpha) <= 1e-3 + 1e-9
    const tol = c.tolerance! + 1e-9
    if (i.fn === 'prefixOf') {
      const want = c.expected as { prefix: boolean; shortCount: number; longCount: number }
      const a = wrap(i.short), b = wrap(i.long)
      expect(a).toHaveLength(want.shortCount)
      expect(b).toHaveLength(want.longCount)
      expect(a.length <= b.length && a.every((g, k) => same(g, b[k]!, tol))).toBe(want.prefix)
      return
    }
    const got = advancedStamps(c.input as never)
    const want = c.expected as { engine: string; tip: unknown; texture: string; stamps: PencilStampV2[] }
    expect(got.engine).toBe(want.engine)
    expect(got.tip).toEqual(want.tip)
    expect(got.texture).toBe(want.texture)
    expect(got.stamps).toHaveLength(want.stamps.length)
    for (const [k, w] of want.stamps.entries()) expect(same(got.stamps[k]!, w, tol), `stamp ${k}: ${JSON.stringify(got.stamps[k])} vs ${JSON.stringify(w)}`).toBe(true)
  },
  'brush.jitter': ({ input, expected, tolerance }) => {
    const got = advancedStamps(input as never).stamps.map((s) => s.angle)
    const want = (expected as { angles: number[] }).angles
    expect(got).toHaveLength(want.length)
    got.forEach((a, k) => expect(Math.abs(a - want[k]!), `stamp ${k}: ${a} vs ${want[k]}`).toBeLessThanOrEqual(tolerance! + 1e-9))
  },
  'brush.advanced.stabilize': ({ input, expected, tolerance }) => {
    const i = input as { fn?: string; short?: { stabilizer: number; points: number[][]; live?: boolean }; long?: { stabilizer: number; points: number[][]; live?: boolean }; stabilizer: number; points: number[][]; live?: boolean }
    const run = (m: { stabilizer: number; points: number[][]; live?: boolean }) => stabilizePoints(m.stabilizer, m.points, m.live ?? false)
    const tol = tolerance! + 1e-9
    const close = (a: number[][], b: number[][]) => a.length === b.length && a.every((p, k) => p.length === b[k]!.length && p.every((v, j) => Math.abs(v - b[k]![j]!) <= tol))
    if (i.fn === 'prefixOf') {
      const want = expected as { prefix: boolean; shortCount: number; longCount: number }
      const a = run(i.short!), b = run(i.long!)
      expect(a).toHaveLength(want.shortCount)
      expect(b).toHaveLength(want.longCount)
      expect(a.length <= b.length && close(a, b.slice(0, a.length))).toBe(want.prefix)
      return
    }
    const want = (expected as { points: number[][] }).points
    const got = run(i)
    expect(close(got, want), `${JSON.stringify(got)} vs ${JSON.stringify(want)}`).toBe(true)
  },
  'brush.advanced.asset': ({ input, expected }) => {
    const i = input as { fn: string; head: string; size: number; width: number; height: number; pixels: number[][]; note: Note }
    if (i.fn === 'alpha') {
      const r = brushAssetAlpha(i.pixels.flat())
      expect('error' in r ? r : { mode: r.mode, alpha: [...r.alpha] }).toEqual(expected)
    } else if (i.fn === 'referenced') expect(brushReferenced(i.note)).toEqual(expected)
    else expect(brushAssetAccept(i)).toEqual(expected)
  },
  'brush.advanced.blend': ({ input, expected }) => {
    const i = input as { tool: string; brush?: unknown; dark?: boolean }
    expect(brushBlend(i.tool, i.brush, i.dark ?? false)).toEqual(expected)
  },
  'brush.advanced.package': ({ input, expected }) => {
    const i = input as { fn: string }
    expect(i.fn === 'build' ? brushPackageBuild(input as never) : brushPackageCheck(input as never)).toEqual(expected)
  },
  'note.brushAdvanced': noteFormatVersion,
  'market.brush': ({ input, expected }) => void expect(marketBrush(input as Parameters<typeof marketBrush>[0])).toEqual(expected),
  'market.image': ({ input, expected }) => void expect(marketImage(input as Parameters<typeof marketImage>[0])).toEqual(expected),
  'market.diary': ({ input, expected }) => void expect(marketDiary(input as Parameters<typeof marketDiary>[0])).toEqual(expected),
  'market.text': ({ input, expected }) => void expect(marketText(input as Parameters<typeof marketText>[0])).toEqual(expected),
  'market.record': ({ input, expected }) => void expect(marketRecord(input as Parameters<typeof marketRecord>[0])).toEqual(expected),
  'market.recordDuplicates': ({ input, expected }) => void expect(marketRecordDuplicates(input as Parameters<typeof marketRecordDuplicates>[0])).toEqual(expected),
  'market.choices': ({ input, expected }) => void expect(marketChoices(input as Parameters<typeof marketChoices>[0])).toEqual(expected),
  'brush.kinds.stamps': (c) => runners['stroke.texture.stamps']!(c),
  'note.brushKinds': noteFormatVersion,
  'note.fill': noteFormatVersion,
  'fill.pick': ({ input, expected }) => {
    const [r, g, b, a] = (input as { rgba: number[] }).rgba as [number, number, number, number]
    expect({ color: fillPick(r, g, b, a) }).toEqual(expected)
  },
  'fill.region': ({ input, expected }) => {
    const i = input as { width: number; height: number; palette: Record<string, string>; rows: string[]; start: [number, number]; color: string; tolerance: number; gap?: number; maxPoints?: number }
    const rgba = new Uint8Array(i.width * i.height * 4)
    let k = 0
    for (const row of i.rows) for (const ch of row) for (let j = 0; j < 8; j += 2) rgba[k++] = parseInt(i.palette[ch]!.slice(j, j + 2), 16)
    expect(fillRegion({ rgba, width: i.width, height: i.height, start: i.start, color: i.color, tolerance: i.tolerance, gap: i.gap, maxPoints: i.maxPoints })).toEqual(expected)
  },
  'stroke.texture.stamps': ({ input, expected, tolerance }) => {
    type In = { tool?: string; id: string; width: number; usePressure: boolean; points: number[][]; density?: number; opacityFactor?: number; live?: boolean }
    const tol = tolerance! + 1e-9
    const make = (m: In) => pencilStampsV2({ ...m, tool: m.tool ?? (input as In).tool })
    const same = (g: PencilStampV2, w: PencilStampV2) =>
      g.variant === w.variant && (['x', 'y', 'size', 'angle'] as const).every((f) => Math.abs(g[f] - w[f]) <= tol) && Math.abs(g.alpha - w.alpha) <= 1e-3 + 1e-9
    const i = input as { fn?: string; short: In; long: In } & In
    if (i.fn === 'prefixOf') {
      const want = expected as { prefix: boolean; shortCount: number; longCount: number }
      const a = make(i.short), b = make(i.long)
      expect(a).toHaveLength(want.shortCount)
      expect(b).toHaveLength(want.longCount)
      expect(a.length <= b.length && a.every((g, k) => same(g, b[k]!))).toBe(want.prefix)
      return
    }
    const want = (expected as { stamps: PencilStampV2[] }).stamps
    const got = make(i)
    expect(got).toHaveLength(want.length)
    for (const [k, w] of want.entries()) expect(same(got[k]!, w), `stamp ${k}: ${JSON.stringify(got[k])} vs ${JSON.stringify(w)}`).toBe(true)
  },
  'brush.alpha': ({ input, expected, tolerance }) => {
    const a = brushAlpha(input as Parameters<typeof brushAlpha>[0])
    expect(Math.abs(a - (expected as { alpha: number }).alpha)).toBeLessThanOrEqual((tolerance ?? 1e-9) + 1e-12)
  },
  'brush.legacyTilt': ({ input, expected }) => {
    expect(brushLegacyTilt((input as { brush?: unknown }).brush)).toEqual(expected)
  },
  'stroke.liveFreeze': ({ input, expected }) => {
    const i = input as { points: number[][]; stamps?: { id: string; width: number; usePressure: boolean; density?: number } }
    expect(liveFreeze(i.points, i.stamps)).toEqual(expected)
  },
  'stroke.outline.highlighter': ({ input, expected, tolerance }) => {
    const i = input as { width: number; points: number[][] }
    const want = (expected as { polygons: number[][][] }).polygons
    const got = highlighterOutline(i.width, i.points)
    expect(got).toHaveLength(want.length)
    expect(typeof tolerance, 'fixture has no tolerance').toBe('number')
    for (const [k, rect] of got.entries()) {
      expect(rect).toHaveLength(want[k]!.length)
      for (const [j, p] of rect.entries()) {
        for (const axis of [0, 1]) expect(Math.abs(p[axis]! - want[k]![j]![axis]!)).toBeLessThanOrEqual(tolerance! + 1e-9)
      }
    }
  },
  'pen.pressureCurve': ({ input, expected, tolerance }) => {
    const i = input as { curve: unknown; usePressure: boolean; pressure: number | null }
    const want = expected as { q: number; factor: number }
    const q = drawPressure(i.curve, i.usePressure, i.pressure)
    expect(Math.abs(q - want.q)).toBeLessThanOrEqual(tolerance!)
    expect(Math.abs(radiusFactor(q) - want.factor)).toBeLessThanOrEqual(tolerance!)
  },
  'stroke.smooth': ({ input, expected, tolerance }) => {
    const i = input as { level: number; points: number[][] }
    const got = smoothPoints(i.points, i.level)
    const want = expected as number[][]
    expect(got).toHaveLength(want.length)
    for (const [k, p] of got.entries()) for (const [j, v] of want[k]!.entries()) expect(Math.abs(p[j]! - v)).toBeLessThanOrEqual(tolerance! + 1e-12)
  },
  'gestures.resolve': ({ input, expected }) => void expect(gesturesResolve(input)).toEqual(expected),
  'gestures.assign': ({ input, expected }) => void expect(gesturesAssign(input as Parameters<typeof gesturesAssign>[0])).toEqual(expected),
  'gestures.twoFinger': ({ input, expected }) => void expect(gesturesTwoFinger(input as Parameters<typeof gesturesTwoFinger>[0])).toEqual(expected),
  'gestures.axis': ({ input, expected }) => void expect(gesturesAxis(input as { dx: number; dy: number })).toEqual(expected),
  'gestures.value': ({ input, expected, tolerance }) => {
    const got = gesturesValue(input as Parameters<typeof gesturesValue>[0]).value
    expect(Math.abs(got - (expected as { value: number }).value)).toBeLessThanOrEqual(tolerance ?? 0)
  },
  'gestures.doubleTap': ({ input, expected }) => void expect(gesturesDoubleTap(input as Parameters<typeof gesturesDoubleTap>[0])).toEqual(expected),
  'settings.sections': ({ input, expected }) => void expect(settingsSections(input as { signedIn: boolean; platform: 'android' | 'web' })).toEqual(expected),
  'settings.search': ({ input, expected }) => void expect(settingsSearch(input as Parameters<typeof settingsSearch>[0])).toEqual(expected),
  'settings.activeSection': ({ input, expected }) => void expect(settingsActiveSection(input as ActiveInput)).toEqual(expected),
  'pen.straighten': ({ input, expected }) => void expect({ active: straightenActive(input as StraightenInput) }).toEqual(expected),
  'shape.lineSnap': ({ input, expected, tolerance }) => {
    const i = input as { start: number[]; end: number[] }
    const got = lineSnapEnd(i.start, i.end)
    ;(expected as { end: number[] }).end.forEach((v, k) => expect(Math.abs(got[k]! - v)).toBeLessThanOrEqual(tolerance! + 1e-12))
  },
  'shape.points': ({ input, expected, tolerance }) => {
    const got = shapePoints((input as { shape: unknown }).shape)!
    const want = (expected as { points: number[][] }).points
    expect(got).toHaveLength(want.length)
    for (const [k, p] of got.entries()) {
      expect(p[2]).toBe(want[k]![2])
      expect(p[3]).toBe(want[k]![3])
      for (const j of [0, 1]) expect(Math.abs(p[j]! - want[k]![j]!)).toBeLessThanOrEqual(tolerance! + 1e-12)
    }
  },
  'shape.corners': ({ input, expected, tolerance }) => {
    const got = shapeCorners((input as { shape: unknown }).shape)!
    const want = (expected as { points: number[][] }).points
    expect(got).toHaveLength(want.length)
    for (const [k, p] of got.entries()) {
      expect(p[2]).toBe(want[k]![2])
      expect(p[3]).toBe(want[k]![3])
      for (const j of [0, 1]) expect(Math.abs(p[j]! - want[k]![j]!)).toBeLessThanOrEqual(tolerance! + 1e-12)
    }
  },
  'shape.outline': ({ input, expected, tolerance }) => {
    const i = input as { points: number[][]; width: number; join: 'miter' | 'round' }
    const got = shapeOutline(i.points, i.width, i.join)!
    const want = (expected as { rings: number[][][] }).rings
    expect(got).toHaveLength(want.length)
    got.forEach((ring, r) => {
      expect(ring).toHaveLength(want[r]!.length)
      ring.forEach((p, k) => p.forEach((v, j) => expect(Math.abs(v - want[r]![k]![j]!)).toBeLessThanOrEqual(tolerance! + 1e-12)))
    })
  },
  'shape.recognizeTilted': ({ input, expected, tolerance }) => {
    const got = recognizeTilted((input as { points: number[][] }).points)
    const want = expected as { shape: Record<string, unknown> | null; line: boolean }
    expect(got.line).toBe(want.line)
    if (!want.shape) return void expect(got.shape).toBeNull()
    expect(got.shape!.kind).toBe(want.shape.kind)
    const flat = (m: Record<string, unknown>) => (m.vertices ? (m.vertices as number[][]).flat() : ['x', 'y', 'width', 'height', 'rotation'].map((k) => m[k] as number))
    const a = flat(got.shape!), b = flat(want.shape)
    expect(a).toHaveLength(b.length)
    a.forEach((v, k) => expect(Math.abs(v - b[k]!)).toBeLessThanOrEqual(tolerance! + 1e-12))
  },
  'shape.holdResize': ({ input, expected, tolerance }) => {
    const i = input as { shape: Shape; P0: number[]; P: number[] }
    const got = holdResize(i.shape, i.P0, i.P)
    const want = (expected as { shape: Record<string, unknown> }).shape
    expect(got.kind).toBe(want.kind)
    const flat = (m: Record<string, unknown>) => (m.vertices ? (m.vertices as number[][]).flat() : ['x', 'y', 'width', 'height', 'rotation'].map((k) => m[k] as number))
    const a = flat(got), b = flat(want)
    expect(a).toHaveLength(b.length)
    a.forEach((v, k) => expect(Math.abs(v - b[k]!)).toBeLessThanOrEqual(tolerance! + 1e-12))
  },
  'shape.recognize': ({ input, expected, tolerance }) => {
    const got = recognizeShape((input as { points: number[][] }).points)
    const want = (expected as { shape: Record<string, unknown> | null }).shape
    if (!want) return void expect(got).toBeNull()
    expect(got!.kind).toBe(want.kind)
    const flat = (m: Record<string, unknown>) => (m.vertices ? (m.vertices as number[][]).flat() : ['x', 'y', 'width', 'height'].map((k) => m[k] as number))
    const a = flat(got!), b = flat(want)
    expect(a).toHaveLength(b.length)
    a.forEach((v, k) => expect(Math.abs(v - b[k]!)).toBeLessThanOrEqual(tolerance! + 1e-12))
  },
  'shape.fromDrag': ({ input, expected, tolerance }) => {
    const i = input as { kind: string; from: number[]; to: number[]; lockRatio: boolean }
    const got = shapeFromDrag(i.kind, i.from, i.to, i.lockRatio)
    const want = (expected as { shape: Record<string, unknown> | null }).shape
    if (!want) return void expect(got).toBeNull()
    expect(got!.kind).toBe(want.kind)
    const near = (a: unknown, b: unknown) => (typeof b === 'number' ? expect(Math.abs((a as number) - b)).toBeLessThanOrEqual(tolerance! + 1e-12) : Array.isArray(b) ? b.forEach((v, k) => near((a as unknown[])[k], v)) : expect(a).toEqual(b))
    for (const k of Object.keys(want)) near(got![k], want[k])
  },
  'shape.resize': ({ input, expected, tolerance }) => {
    const i = input as { shape: Shape; handle: string; to: number[]; keepRatio: boolean }
    const got = shapeResize(i.shape, i.handle, i.to, i.keepRatio)!
    const want = (expected as { shape: Record<string, unknown> }).shape
    expect(got.kind).toBe(want.kind)
    const flat = (m: Record<string, unknown>) => (m.vertices ? (m.vertices as number[][]).flat() : ['x', 'y', 'width', 'height', 'rotation'].map((k) => m[k] as number))
    const a = flat(got), b = flat(want)
    expect(a).toHaveLength(b.length)
    a.forEach((v, k) => expect(Math.abs(v - b[k]!)).toBeLessThanOrEqual(tolerance! + 1e-12))
  },
  'shape.rotate': ({ input, expected, tolerance }) => {
    const i = input as { shape: Shape; to: number[] }
    expect(Math.abs(shapeRotate(i.shape, i.to) - (expected as { rotation: number }).rotation)).toBeLessThanOrEqual(tolerance! + 1e-12)
  },
  'pen.palette': penKinds,
  'pen.kinds': penKinds,
  'pen.icon': penIconRunner,
  'tools.offList': toolsOffListRunner,
  'tools.slots': toolsSlotsRunner,
  'usericon.add': async ({ input, expected }) => void expect(await userIconAdd(input as Parameters<typeof userIconAdd>[0])).toEqual(expected),
  'usericon.assign': ({ input, expected }) => void expect(userIconAssign(input as Parameters<typeof userIconAssign>[0])).toEqual(expected),
  'usericon.choices': async ({ input, expected }) => void expect(await userIconChoices(input as Parameters<typeof userIconChoices>[0])).toEqual(expected),
  'market.iconpack': ({ input, expected }) => void expect(marketIconpack(input as Parameters<typeof marketIconpack>[0])).toEqual(expected),
  'market.iconRecord': ({ input, expected }) => void expect(marketRecord(input as Parameters<typeof marketRecord>[0])).toEqual(expected),
  'toolicon.validate': ({ input, expected }) => void expect(validateToolIcon(withDom((input as { svg: string }).svg))).toEqual(expected),
  'toolicon.parse': ({ input, expected }) => void expect(parseToolIcon(withDom((input as { svg: string }).svg))).toEqual(expected),
  'pen.switchKind': ({ input, expected }) => {
    const i = input as { slot: Pen; to: PenTool }
    expect({ slot: switchKind(i.slot, i.to) }).toEqual(expected)
  },
  'page.background': ({ input, expected }) => {
    const i = input as { background: string; width: number; height: number }
    expect(pageBackground(i.background, i.width, i.height)).toEqual(expected)
  },
  'page.paper': ({ input, expected }) => {
    const i = input as { background: string; width: number; height: number; paper?: unknown }
    expect(pageBackground(i.background, i.width, i.height, i.paper)).toEqual(expected)
  },
  'note.paper': noteFormatVersion,
  'note.link': noteFormatVersion,
  'ops.setPaper': opRunner,
  'ops.setNewBackground': opRunner,
  'invert.paperColor': ({ input, expected }) => void expect(invertLayers(input as Parameters<typeof invertLayers>[0])).toEqual(expected),
  'export.paper': ({ input, expected }) => void expect(exportPaper(input as Parameters<typeof exportPaper>[0])).toEqual(expected),
  'sync.hasUnsent': ({ input, expected }) => {
    expect(hasUnsentRule(input)).toEqual(expected)
  },
  'drive.duplicates': ({ input, expected }) => {
    expect(driveDuplicatesRule(input as Parameters<typeof driveDuplicatesRule>[0])).toEqual(expected)
  },
  'sync.errorClass': ({ input, expected }) => {
    expect(errorClassRule(input as Record<string, unknown>)).toEqual(expected)
  },
  'sync.uploadKind': ({ input, expected }) => void expect(uploadKindRule(input)).toEqual(expected),
  'sync.staleHead': ({ input, expected }) => void expect(staleHeadRule(input)).toEqual(expected),
  'sync.verifyPlan': ({ input, expected }) => void expect(verifyPlanRule(input)).toEqual(expected),
  'sync.backoff': ({ input, expected }) => void expect(backoffRule(input)).toEqual(expected),
  'sync.stateMachine': ({ input, expected }) => void expect(stateMachineRule(input)).toEqual(expected),
  'drive.fileName': ({ input, expected }) => void expect(driveFileNameRule(input)).toEqual(expected),
  'drive.remoteTitle': ({ input, expected }) => void expect(driveRemoteTitleRule(input as Parameters<typeof driveRemoteTitleRule>[0])).toEqual(expected),
  'drive.listSummary': ({ input, expected }) => void expect(listSummaryRule(input)).toEqual(expected),
  'merge.page3way': mergeRunner,
  'merge.paper': mergeRunner,
  'merge.link': mergeRunner,
  'merge.staleSeq': mergeRunner,
  'merge.seqAfterMerge': mergeRunner,
  'merge.conflictSidecar': mergeRunner,
  'merge.order': mergeRunner,
  'merge.meta': mergeRunner,
  'merge.unknownFields': mergeRunner,
  'merge.formatVersion': mergeRunner,
  'merge.undoDrop': mergeRunner,
  'merge.pageOps': mergeRunner,
  'merge.requeue': ({ input, expected }) => {
    expect(mergeRequeue(input as Parameters<typeof mergeRequeue>[0])).toEqual(expected)
  },
  'merge.resolve': ({ input, expected }) => {
    const i = input as { note: Note; conflict: Conflict; sidecar: Sidecar; choice: unknown; ctx: MergeCtx }
    expect(resolveConflict(i.note, i.conflict, i.sidecar, i.choice, i.ctx)).toEqual(expected)
  },
  'merge.keepBothConverge': ({ input, expected }) => {
    type Side = { note: Note; conflict: Conflict; sidecar: Sidecar; ctx: MergeCtx }
    const i = input as { base: Note; a: Side; b: Side; ctx: MergeCtx }
    const res = (s: Side) => resolveConflict(s.note, s.conflict, s.sidecar, 'both', s.ctx)
    const a = res(i.a)
    const b = res(i.b)
    expect('note' in a && 'note' in b, 'both sides resolve').toBe(true)
    const [an, bn] = [(a as { note: Note }).note, (b as { note: Note }).note]
    expect({ a, b, ab: merge(i.base, an, bn, i.ctx), ba: merge(i.base, bn, an, i.ctx) }).toEqual(expected)
  },
  'version.list': ({ input, expected }) => void expect(versionListRule(input)).toEqual(expected),
  'version.keepForever': ({ input, expected }) => void expect(keepForeverRule(input)).toEqual(expected),
  'ops.restoreNote': ({ input, expected }) => {
    const j = input as { note: Parameters<typeof restoreNote>[0]; op: Parameters<typeof restoreNote>[1]; ctx: Parameters<typeof restoreNote>[2]; conflicts: Parameters<typeof restoreNote>[3] }
    expect(restoreNote(j.note, j.op, j.ctx, j.conflicts)).toEqual(expected)
  },
  'ops.restorePage': ({ input, expected }) => {
    const j = input as { note: Parameters<typeof restorePage>[0]; op: Parameters<typeof restorePage>[1]; ctx: Parameters<typeof restorePage>[2]; conflicts: Parameters<typeof restorePage>[3] }
    expect(restorePage(j.note, j.op, j.ctx, j.conflicts)).toEqual(expected)
  },
  'synclog.entry': ({ input, expected }) => {
    expect(checkLogEntry((input as { entry: unknown }).entry)).toEqual(expected)
  },
  'select.lasso': ({ input, expected }) => {
    const i = input as { elements: El[]; polygon: P[] }
    expect(selectLasso(i.elements, i.polygon)).toEqual(expected)
  },
  'select.tap': ({ input, expected }) => {
    const i = input as { elements: El[]; point: P; tolerance?: number }
    expect(selectTap(i.elements, i.point, i.tolerance)).toEqual(expected)
  },
  'select.rect': ({ input, expected }) => {
    const i = input as { elements: El[]; rect: [number, number, number, number] }
    expect(selectRect(i.elements, i.rect)).toEqual(expected)
  },
  'page.outOfBounds': ({ input, expected }) => {
    const i = input as { width: number; height: number; elements: El[] }
    expect({ ids: pageOutOfBounds(i.width, i.height, i.elements) }).toEqual(expected)
  },
  'toolbar.snap': ({ input, expected }) => {
    const i = input as { pointer: { x: number; y: number }; bar: { w: number; h: number }; win: { w: number; h: number } }
    expect(dockAtPointer(i.pointer, i.bar, i.win)).toBe(expected)
  },
  'bubble.tail': ({ input, expected }) => {
    type R = { left: number; top: number; w: number; h: number }
    const i = input as { win: { w: number; h: number }; bar: R; tool: R; bubble: { w: number; h: number }; vertical: boolean }
    const box = (r: R) => ({ left: r.left, top: r.top, right: r.left + r.w, bottom: r.top + r.h })
    const p = placeBubble(box(i.bar), box(i.tool), i.bubble, i.win)
    const e = expected as Record<string, unknown>
    // `left`/`top` are only in cases where Android's 8 dp and web's 12 px window margin cannot differ.
    expect(Object.fromEntries(Object.keys(e).map((k) => [k, p[k as keyof typeof p]]))).toEqual(e)
  },
  'library.folderName': ({ input, expected }) => void expect(libraryFolderName(input as Parameters<typeof libraryFolderName>[0])).toEqual(expected),
  'library.createFolder': ({ input, expected }) => void expect(libraryCreateFolder(input as Parameters<typeof libraryCreateFolder>[0])).toEqual(expected),
  'library.setFolderColor': ({ input, expected }) => void expect(librarySetFolderColor(input as Parameters<typeof librarySetFolderColor>[0])).toEqual(expected),
  'library.renameFolder': ({ input, expected }) => void expect(libraryRenameFolder(input as Parameters<typeof libraryRenameFolder>[0])).toEqual(expected),
  'library.moveFolder': ({ input, expected }) => void expect(libraryMoveFolder(input as Parameters<typeof libraryMoveFolder>[0])).toEqual(expected),
  'library.moveNote': ({ input, expected }) => void expect(libraryMoveNote(input as Parameters<typeof libraryMoveNote>[0])).toEqual(expected),
  'library.renameNote': ({ input, expected }) => void expect(libraryRenameNote(input as Parameters<typeof libraryRenameNote>[0])).toEqual(expected),
  'library.setCover': ({ input, expected }) => void expect(librarySetCover(input as Parameters<typeof librarySetCover>[0])).toEqual(expected),
  'library.coverResolve': ({ input, expected }) => void expect(libraryCoverResolve(input as Parameters<typeof libraryCoverResolve>[0])).toEqual(expected),
  'library.normalize': ({ input, expected }) => void expect(libraryNormalize(input as Parameters<typeof libraryNormalize>[0])).toEqual(expected),
  'library.sort': ({ input, expected }) => void expect(librarySort(input as Parameters<typeof librarySort>[0])).toEqual(expected),
  'library.search': ({ input, expected }) => void expect(librarySearch(input as Parameters<typeof librarySearch>[0])).toEqual(expected),
  'library.tree': ({ input, expected }) => void expect(libraryTree(input as Parameters<typeof libraryTree>[0])).toEqual(expected),
  'trash.trashNote': ({ input, expected }) => void expect(trashNoteRule(input as Parameters<typeof trashNoteRule>[0])).toEqual(expected),
  'trash.trashFolder': ({ input, expected }) => void expect(trashFolderRule(input as Parameters<typeof trashFolderRule>[0])).toEqual(expected),
  'trash.restoreNote': ({ input, expected }) => void expect(trashRestoreRule(input as Parameters<typeof trashRestoreRule>[0])).toEqual(expected),
  'trash.restoreFolder': ({ input, expected }) => void expect(trashRestoreRule(input as Parameters<typeof trashRestoreRule>[0])).toEqual(expected),
  'trash.purgeItem': ({ input, expected }) => void expect(trashPurgeRule(input as Parameters<typeof trashPurgeRule>[0])).toEqual(expected),
  'trash.emptyTrash': ({ input, expected }) => void expect(trashEmptyRule(input as Parameters<typeof trashEmptyRule>[0])).toEqual(expected),
  'trash.list': ({ input, expected }) => void expect(trashListRule(input as Parameters<typeof trashListRule>[0])).toEqual(expected),
  'trash.access': ({ input, expected }) => void expect(trashAccessRule(input as Parameters<typeof trashAccessRule>[0])).toEqual(expected),
  'trash.remoteTrashed': ({ input, expected }) => void expect(trashRemoteRule(input as Parameters<typeof trashRemoteRule>[0])).toEqual(expected),
  'drive.trashbinFolder': ({ input, expected }) => void expect(driveTrashbinFolderRule(input as Parameters<typeof driveTrashbinFolderRule>[0])).toEqual(expected),
  'export.range': ({ input, expected }) => void expect(exportRange(input as Parameters<typeof exportRange>[0])).toEqual(expected),
  'export.fileName': ({ input, expected }) => void expect(exportFileName(input as Parameters<typeof exportFileName>[0])).toEqual(expected),
  'export.link': ({ input, expected }) => void expect(exportPlan(input as Parameters<typeof exportPlan>[0])).toEqual(expected),
  'export.plan': ({ input, expected }) => void expect(exportPlan(input as Parameters<typeof exportPlan>[0])).toEqual(expected),
  'pdf.exportStructure': ({ input, expected }) => void expect(exportPlan(input as Parameters<typeof exportPlan>[0])).toEqual(expected),
  'invert.color': ({ input, expected, tolerance }) => near(invertColor(input as { color: string }), expected, tolerance),
  'invert.ink': ({ input, expected, tolerance }) => near(invertInk(input as { color: string }), expected, tolerance),
  'invert.paper': ({ expected }) => void expect(invertPaper()).toEqual(expected),
  'invert.highlighter': ({ input, expected, tolerance }) => near(invertHighlighter(input as { colors: string[] }), expected, tolerance),
  'invert.background': ({ input, expected, tolerance }) => near(invertBackground(input as { background: string }), expected, tolerance),
  'invert.layers': ({ input, expected }) => void expect(invertLayers(input as Parameters<typeof invertLayers>[0])).toEqual(expected),
  'puck.arc': ({ input, expected, tolerance }) => deepNear(puckArc(input as Parameters<typeof puckArc>[0]), expected, tolerance!),
  'puck.hit': ({ input, expected }) => expect(puckHit(input as Parameters<typeof puckHit>[0])).toEqual(expected),
  'puck.value': ({ input, expected, tolerance }) => near(puckValue(input as Parameters<typeof puckValue>[0]), expected, tolerance),
  'zoom.snap': ({ input, expected }) => {
    const i = input as { scale: number; fitScale: number }
    expect(snapScale(i.scale, i.fitScale)).toBe(expected)
  },
}

// Rules whose fixture must exist and be valid but have no runner yet.
// Sync rules (Story 3.2) arrive with the web sync stories (3.4, 3.6, 3.10, ...);
// each story removes its rule here when it adds the runner.
// Selection and edit rules (Story 4.1) arrive with the web stories 4.3, 4.5, 4.7.
const PENDING: string[] = [
  // Epic 24 pen kinds (Story 24.1): the runners arrive with Story 24.3 (pen.*,
  // note.penKinds, stroke.outline.fountain), 24.5 (pencil), 24.7 (tape).
  // Epic 25/26 (Stories 25.1, 26.1): runners arrive with the 25.x and 26.x web stories.
  'note.shape',
  // Favorites (Epic 57) are Android only for now.
  'favorites.toggle',
  'favorites.list',
  // Library rules (Story 7.1) arrive with the web stories 7.4, 7.6, 7.8, 7.10.
]

function toolsOffListRunner({ input, expected }: Case) {
  const i = input as { stored?: unknown; set?: { id: string; off: boolean } }
  let off = readOffList(i.stored)
  const can = i.set?.off ? { canDisable: canDisable(off, i.set.id) } : {}
  if (i.set) off = setToolOff(off, i.set.id, i.set.off)
  expect({ off, enabledPens: enabledPens(off), ...can }).toEqual(expected)
}

function toolsSlotsRunner({ input, expected }: Case) {
  const i = input as { slots: string[]; off: unknown; selected: number }
  expect(toolSlots(i.slots, readOffList(i.off), i.selected)).toEqual(expected)
}

function penIconRunner({ input, expected }: Case) {
  const i = input as { tool: string; color: string; width: number; texture?: string }
  expect(penIcon(i.tool, i.color, i.width, i.texture)).toEqual(expected)
}

function mergeRunner({ input, expected }: Case) {
  const i = input as { base: Note | null; local: Note; remote: Note; ctx: MergeCtx }
  expect(merge(i.base, i.local, i.remote, i.ctx)).toEqual(expected)
}

function historyRunner({ input, expected }: Case) {
  type Step = { kind: 'do' | 'undo' | 'redo'; op?: Op; ctx: Ctx }
  const i = input as { note: Note; steps: Step[] }
  const h = new History(i.note)
  const errors = i.steps.map((s) =>
    s.kind === 'do' ? h.doOp(s.op!, s.ctx) : s.kind === 'undo' ? h.undo(s.ctx) : h.redo(s.ctx),
  )
  expect({ note: h.note, undoDepth: h.undoDepth, redoDepth: h.redoDepth, errors }).toEqual(expected)
}

function opRunner({ input, expected }: Case) {
  const i = input as { note: Note; op: Op; ctx: Ctx; undoCtx?: Ctx }
  let r = applyOp(i.note, i.op, i.ctx)
  // Inverse case: the inverse goes onto the result; only its note is compared.
  if (i.undoCtx && 'note' in r && r.inverse) {
    const u = applyOp(r.note, r.inverse, i.undoCtx)
    r = 'note' in u ? { note: u.note, inverse: null } : u
    expect({ note: (r as { note: Note }).note }).toEqual(expected)
    return
  }
  expect(r).toEqual(expected)
}

// The tool icon checks read XML with DOMParser, which the node environment does not have.
function withDom(svg: string): string {
  if (typeof DOMParser === 'undefined') (globalThis as { DOMParser?: unknown }).DOMParser = new JSDOM('').window.DOMParser
  return svg
}
withDom('') // pen.icon reads the icon files too

const sharedDir = fileURLToPath(new URL('../../test/', import.meta.url))

function loadFixtures(dir: string, pending: string[] = PENDING): Map<string, Case[]> {
  if (!existsSync(dir)) {
    throw new Error(
      `Fixture folder not found: ${dir}\n` +
        '루트 kkeujeok 레포 안에 클론했는지 확인하세요 ' +
        '(kkeujeok-web must be cloned inside the root kkeujeok repo, next to test/).',
    )
  }
  const fixtures = new Map<string, Case[]>()
  const seen = new Set<string>()
  for (const file of readdirSync(dir)) {
    // Generator scripts, not fixtures.
    // test/pdf holds the sample PDF files and their manifest.
    if (file === 'README.md' || file === 'tools' || file === 'pdf') continue
    const bad = (why: string) => new Error(`Bad fixture ${file}: ${why}`)
    // Anything else in the folder (a subfolder, "x.JSON", "x.json.bak") would
    // otherwise be skipped without a word.
    if (!file.endsWith('.json')) throw bad('not a "<rule id>.json" file')
    const id = file.slice(0, -'.json'.length)
    // The id pattern from spec/README.md. Also keeps ids like "constructor"
    // from finding an inherited property in `runners`.
    if (!/^[a-z][a-z0-9]*\.[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)?$/.test(id)) throw bad('file name is not a rule id')
    let data: { rule?: unknown; cases?: unknown }
    try {
      data = JSON.parse(readFileSync(join(dir, file), 'utf8'))
    } catch (e) {
      throw bad(`not valid JSON (${(e as Error).message})`)
    }
    if (data === null || typeof data !== 'object') throw bad('top level is not an object')
    if (data.rule !== id) {
      throw bad(`"rule" is ${JSON.stringify(data.rule)}, expected "${id}" (the file name)`)
    }
    const cases: unknown = data.cases
    if (!Array.isArray(cases) || cases.length === 0) throw bad('"cases" is missing or empty')
    const names = new Set<string>()
    for (const [i, c] of cases.entries()) {
      if (c === null || typeof c !== 'object') throw bad(`case ${i} is not an object`)
      if (typeof c.name !== 'string' || c.name === '') throw bad(`case ${i} has no "name"`)
      if (names.has(c.name)) throw bad(`duplicate case name "${c.name}"`)
      names.add(c.name)
      if (!('input' in c) || !('expected' in c)) {
        throw bad(`case "${c.name}" needs both "input" and "expected"`)
      }
    }
    seen.add(id)
    const run = runners[id]
    if (run && pending.includes(id)) {
      throw new Error(`Rule "${id}" has a runner but is still listed in PENDING: remove it from PENDING.`)
    }
    if (!run && pending.includes(id)) continue
    if (!run) {
      throw new Error(
        `Fixture ${file} has no test: rule "${id}" is not implemented in the web client. ` +
          'Add it to `runners` in tests/fixtures.test.ts.',
      )
    }
    const tolerance = (data as { tolerance?: unknown }).tolerance
    fixtures.set(
      id,
      (cases as Case[]).map((c) => (typeof tolerance === 'number' ? { ...c, tolerance } : c)),
    )
  }
  for (const id of Object.keys(runners)) {
    if (!fixtures.has(id)) throw new Error(`Fixture file missing: ${join(dir, `${id}.json`)}`)
  }
  for (const id of pending) {
    if (!seen.has(id)) throw new Error(`Fixture file missing: ${join(dir, `${id}.json`)}`)
  }
  return fixtures
}

// Thrown at collection time on purpose: a broken setup fails the run, never skips.
for (const [id, cases] of loadFixtures(sharedDir)) {
  describe(id, () => {
    for (const c of cases) test(c.name, async () => void (await runners[id]!(c)))
  })
}

describe('harness refuses a broken setup', () => {
  const good = readFileSync(join(sharedDir, 'number.round2.json'), 'utf8')
  // A temp folder holding exactly the given files (removed on exit).
  const made: string[] = []
  const mkOnly = (files: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), 'kkj-fixtures-'))
    made.push(dir)
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
    return dir
  }
  afterAll(() => made.forEach((d) => rmSync(d, { recursive: true })))
  const loadOnly = (files: Record<string, string>) => loadFixtures(mkOnly(files))
  // The real fixture plus the given extra files.
  const real = Object.fromEntries(
    readdirSync(sharedDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => [f, readFileSync(join(sharedDir, f), 'utf8')]),
  )
  const loadWith = (files: Record<string, string>) => loadOnly({ ...real, ...files })

  test('fixture folder missing', () => {
    const missing = join(tmpdir(), 'kkj-fixtures-does-not-exist')
    expect(() => loadFixtures(missing)).toThrow('루트 kkeujeok 레포 안에 클론했는지 확인')
    expect(() => loadFixtures(missing)).toThrow(missing)
  })

  test('fixture with no test', () => {
    const fixture = JSON.stringify({ rule: 'stroke.hitTest', cases: [{ name: 'a', input: 1, expected: 1 }] })
    expect(() => loadWith({ 'stroke.hitTest.json': fixture })).toThrow('"stroke.hitTest"')
  })

  test('rule differs from file name', () => {
    const fixture = JSON.stringify({ rule: 'number.round3', cases: [{ name: 'a', input: 1, expected: 1 }] })
    expect(() => loadWith({ 'number.round2.json': fixture })).toThrow(/number\.round2\.json.*"rule"/)
  })

  test('empty cases', () => {
    const fixture = JSON.stringify({ rule: 'number.round2', cases: [] })
    expect(() => loadWith({ 'number.round2.json': fixture })).toThrow(/number\.round2\.json.*"cases"/)
  })

  test('case without input or expected', () => {
    const fixture = JSON.stringify({ rule: 'number.round2', cases: [{ name: 'a' }] })
    expect(() => loadWith({ 'number.round2.json': fixture })).toThrow(/needs both/)
  })

  test('runner whose fixture file is gone', () => {
    expect(() => loadOnly({})).toThrow(/Fixture file missing.*number\.round2\.json/)
  })

  test('entry that is not a rule id .json file', () => {
    expect(() => loadWith({ 'stroke.hitTest.JSON': good })).toThrow('stroke.hitTest.JSON')
    expect(() => loadWith({ 'constructor.json': good })).toThrow('not a rule id')
  })

  test('two-dot rule id accepted; listed pending rule needs no runner; unlisted still fails', () => {
    const fx = (rule: string) => JSON.stringify({ rule, cases: [{ name: 'a', input: 1, expected: 1 }] })
    expect(loadFixtures(sharedDir).has('stroke.outline.pen')).toBe(true)
    expect(loadFixtures(sharedDir).get('stroke.outline.pen')![0]!.tolerance).toBe(0.02)
    // a synthetic pending id, next to the real pending rules (the real fixtures include them)
    const only = ['stroke.hitTest', ...PENDING]
    expect(loadFixtures(mkOnly({ ...real, 'stroke.hitTest.json': fx('stroke.hitTest') }), only).has('stroke.hitTest')).toBe(false)
    expect(() => loadWith({ 'stroke.hitTest.json': fx('stroke.hitTest') })).toThrow('"stroke.hitTest"')
  })

  test('a PENDING rule that has a runner fails', () => {
    expect(() => loadFixtures(sharedDir, [...PENDING, 'sync.hasUnsent'])).toThrow(/"sync\.hasUnsent".*PENDING/)
    expect(PENDING).not.toContain('sync.hasUnsent')
    expect(PENDING).not.toContain('synclog.entry')
  })

  test('number.round2 case with non-number values', () => {
    const run = runners['number.round2']!
    expect(() => run({ name: 'a', input: 'abc', expected: 'abc' })).toThrow('JSON numbers')
    expect(() => run({ name: 'a', input: null, expected: 0 })).toThrow('JSON numbers')
  })
})
