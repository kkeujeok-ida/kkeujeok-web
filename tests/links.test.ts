// @vitest-environment jsdom
import 'fake-indexeddb/auto'
// Links made in a note (spec link.md): which presses follow one, the lasso menu's dialog, and the drawn underline.
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { LINK_COLOR } from '../src/model/link'
import { defaultPen } from '../src/model/pen'
import { History } from '../src/ops/history'
import { createNote } from '../src/ops/ops'
import { paintPage, StrokePathCache } from '../src/render/pagePainter'
import { deleteNoteDatabase } from '../src/storage/noteDb'
import { type NoteStore, openNoteStore } from '../src/storage/noteStore'
import { savesSettled } from '../src/storage/saveQueue'
import { NoteEditor } from '../src/ui/library/NoteEditor'
import { type LinkGoal, Writer } from '../src/ui/library/writer'
import { type Mounted, mountUi, sleep } from './syncUiHarness'
import { NID, PA, PB, mkNote } from './uploadHarness'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const proto = HTMLCanvasElement.prototype
const origRect = proto.getBoundingClientRect
const origCtx = proto.getContext
// Its box is 100,100..300,140.
const ink = (id: string, extra: object = {}) => ({ id, type: 'stroke', tool: 'pen', color: '#000000', width: 2, usePressure: true, points: [[101, 101, 0.5, 0], [299, 139, 0.5, 10]], ...extra })
const link = (to: object) => ({ link: { id: 'l', ...to } })

beforeEach(() => {
  proto.getBoundingClientRect = () => ({ width: 595, height: 842, left: 0, top: 0, right: 595, bottom: 842, x: 0, y: 0, toJSON() {} }) as DOMRect
  proto.getContext = (() => new Proxy({}, { get: (_t, k) => (k === 'canvas' ? { width: 595, height: 842 } : () => (k === 'getTransform' ? { a: 1 } : undefined)), set: () => true })) as never
})
afterEach(() => {
  proto.getBoundingClientRect = origRect
  proto.getContext = origCtx
})

function make(...elements: object[]) {
  const r = createNote({ title: 't', existingTitles: [], background: 'plain', orientation: 'portrait', noteId: 'n', pageId: 'p', pageRev: 'r', metaRev: 'm', orderRev: 'o', now: '2026-12-01T00:00:00.000Z', editedBy: 'x' })
  if ('error' in r) throw new Error(r.error)
  Object.assign(r.note.pages[0]!, { width: 595, height: 842, elements })
  const canvas = document.createElement('canvas')
  document.body.append(canvas)
  const w = new Writer(new History(r.note), { writeNote: async () => {}, close: () => {} } as never, () => defaultPen, () => {}, () => 'X')
  const went: LinkGoal[] = []
  w.onLink = (_p, l) => went.push(l)
  w.attach(canvas)
  const press = (x: number, y: number, pointerType = 'mouse') => {
    for (const name of ['pointerdown', 'pointerup']) canvas.dispatchEvent(new PointerEvent(name, { bubbles: true, cancelable: true, pointerId: 1, pointerType, clientX: x, clientY: y, button: 0, buttons: name === 'pointerup' ? 0 : 1 }))
  }
  return { w, went, press, count: () => w.history.note.pages[0]!.elements.length }
}

test('a click or finger tap in the link box follows without a trace; a stylus draws', () => {
  const { w, went, press, count } = make(ink('a', link({ url: 'https://example.com' })))
  press(120, 135) // off the ink
  press(120, 135, 'touch')
  expect(went).toEqual([{ uri: 'https://example.com' }, { uri: 'https://example.com' }])
  expect([count(), w.history.undoDepth]).toEqual([1, 0])
  press(120, 135, 'pen')
  expect([went.length, count()]).toEqual([2, 2])
})

test('a linked text box or sticky is followed; an unlinked one over the link, or a tape, takes the tap', () => {
  const text = (extra = {}) => ({ id: 't', type: 'text', x: 100, y: 100, width: 200, rotation: 0, text: 'go', runs: [], size: 16, color: '#000000', bold: false, italic: false, ...extra })
  const sticky = (extra = {}) => ({ id: 's', type: 'sticky', x: 100, y: 80, width: 120, height: 120, color: '#fff3a6', elements: [], ...extra })
  const tape = ink('k', { tool: 'tape', width: 20, points: [[100, 110, 0.5, 0], [300, 110, 0.5, 10]] })
  const goes = (...els: object[]) => {
    const { went, press } = make(...els)
    press(120, 110)
    return went.length
  }
  const base = ink('a', link({ page: 'q' }))
  expect([goes(text(link({ page: 'q' }))), goes(sticky(link({ page: 'q' })))]).toEqual([1, 1])
  expect([goes(base, text()), goes(base, sticky()), goes(base, tape)]).toEqual([0, 0, 0])
  // What a linked sticky covers does not count.
  expect([goes(text(), sticky(link({ page: 'q' }))), goes(tape, sticky(link({ page: 'q' })))]).toEqual([1, 1])
  expect(goes(base, text({ y: 114 }))).toBe(1) // near the text box is not on it
})

test('the underline is drawn, and follows a dragged selection', () => {
  const rects: unknown[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get: (t, k) => (k === 'fillRect' ? (...a: number[]) => t.fillStyle === LINK_COLOR && rects.push(a) : k === 'canvas' ? { width: 595, height: 842 } : k in t ? t[k as string] : () => undefined),
    set: (t, k, v) => ((t[k as string] = v), true),
  }) as unknown as CanvasRenderingContext2D
  const page = { id: 'p', width: 595, height: 842, background: 'plain', rev: 'r', seq: 1, editedAt: '', editedBy: '', elements: [ink('a', link({ page: 'q' }))] } as never
  const view = { scale: 1, offsetX: 0, offsetY: 0 }
  paintPage(ctx, page, view, new StrokePathCache())
  paintPage(ctx, page, view, new StrokePathCache(), null, null, undefined, null, false, undefined, { ids: new Set(['a']), m: [1, 0, 0, 1, 10, 20] })
  expect(rects).toEqual([[100, 141.5, 200, 1], [110, 161.5, 200, 1]])
  // The fill tool's and eyedropper's raster has none.
  paintPage(ctx, page, view, new StrokePathCache(), null, null, undefined, null, false, undefined, null, true, undefined, false, false)
  expect(rects).toHaveLength(2)
})

test('the menu dialog puts, changes and removes a link, one undo step each; a page link jumps and offers the way back', async () => {
  let m: Mounted | undefined
  const stores: NoteStore[] = []
  let writer!: Writer
  const attach = Writer.prototype.attach
  vi.spyOn(Writer.prototype, 'attach').mockImplementation(function (this: Writer, c) {
    writer = this
    return attach.call(this, c)
  })
  const go = vi.spyOn(Writer.prototype, 'goToPage').mockImplementation(() => {})
  try {
    const note = mkNote({ pages: { [PA]: 'a1', [PB]: 'b1' } })
    note.pages[0]!.elements = [ink('a')] as never
    const s = openNoteStore()
    await s.writeNote(note)
    s.close()
    m = mountUi(createElement(NoteEditor, { noteId: NID, openStore: () => (stores.push(openNoteStore()), stores.at(-1)!) }))
    await sleep(80)
    const ui = m
    const button = (name: string) => ui.qa<HTMLButtonElement>('button').find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name)
    const click = (name: string) => act(() => void button(name)!.click())
    const stored = () => (writer.history.note.pages[0]!.elements[0] as { link?: object }).link
    act(() => {
      writer.setTool('lasso')
      ;(writer as unknown as { setSelection(p: string, ids: string[]): void }).setSelection(PA, ['a'])
    })
    await sleep(20)

    click('링크')
    expect(button('링크 지우기')).toBeUndefined()
    click('주소로 링크') // empty: refused
    expect(ui.q('[role="dialog"]')!.textContent).toContain('http://나 https://로 시작하는')
    click('2페이지')
    expect(ui.q('[role="dialog"]')).toBeNull()
    expect(stored()).toMatchObject({ page: PB })
    expect(writer.history.undoDepth).toBe(1)
    await sleep(20)

    click('링크')
    expect(button('2페이지')!.getAttribute('aria-pressed')).toBe('true')
    click('링크 지우기')
    expect(stored()).toBeUndefined()
    expect(writer.history.undoDepth).toBe(2)

    act(() => writer.onLink(PA, { page: PB }))
    expect(go).toHaveBeenLastCalledWith(1)
    click('돌아가기')
    expect(go).toHaveBeenLastCalledWith(0)
    act(() => writer.onLink(PA, { page: 'gone' }))
    expect(go).toHaveBeenCalledTimes(2)
    expect(ui.host.textContent).toContain('연결된 페이지가 이 노트에 없어요')
  } finally {
    m?.unmount()
    await savesSettled()
    stores.forEach((s) => s.close())
    location.hash = ''
    vi.restoreAllMocks()
    await deleteNoteDatabase()
  }
})
