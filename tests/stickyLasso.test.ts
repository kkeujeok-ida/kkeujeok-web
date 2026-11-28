// @vitest-environment jsdom
// The lasso and sticky notes (spec/sticky.md "Selection").
import { afterEach, beforeEach, expect, test } from 'vitest'
import { defaultPen } from '../src/model/pen'
import { pasteIdCount } from '../src/model/sticky'
import { History } from '../src/ops/history'
import { createNote } from '../src/ops/ops'
import { Writer } from '../src/ui/library/writer'

const proto = HTMLCanvasElement.prototype
const origRect = proto.getBoundingClientRect
const origCtx = proto.getContext
let canvas: HTMLCanvasElement

beforeEach(() => {
  proto.getBoundingClientRect = () => ({ width: 595, height: 842, left: 0, top: 0, right: 595, bottom: 842, x: 0, y: 0, toJSON() {} }) as DOMRect
  proto.getContext = (() => new Proxy({}, { get: (_t, k) => (k === 'canvas' ? undefined : () => undefined) })) as never
  canvas = document.createElement('canvas')
  document.body.append(canvas)
})
afterEach(() => {
  proto.getBoundingClientRect = origRect
  proto.getContext = origCtx
  canvas.remove()
})

type Note_ = { id: string; type: string; x: number; y: number; width: number; elements: { id: string; points: number[][] }[] }
const child = { id: 'k', type: 'stroke', tool: 'pen', color: '#000000', width: 2, usePressure: false, points: [[10, 40, 0.5, 0], [50, 40, 0.5, 10]] }
const note = { id: 's', type: 'sticky', x: 100, y: 100, width: 160, height: 160, color: '#fff3a6', elements: [child] }

function make() {
  const r = createNote({ title: 't', existingTitles: [], background: 'plain', orientation: 'portrait', noteId: 'n', pageId: 'p', pageRev: 'r', metaRev: 'm', orderRev: 'o', now: '2026-10-11T00:00:00.000Z', editedBy: 'x' })
  if ('error' in r) throw new Error('note')
  r.note.pages[0]!.elements.push(structuredClone(note) as never)
  const w = new Writer(new History(r.note), () => {}, () => defaultPen, () => 'x', () => {}, () => {}, () => {})
  w.attach(canvas)
  w.setTool('lasso')
  return w
}
const els = (w: Writer) => w.history.note.pages[0]!.elements as unknown as Note_[]
const ev = (w: Writer, name: string, x: number, y: number) => {
  const v = (w as unknown as { viewport: { scale: number; offsetX: number; offsetY: number } }).viewport
  canvas.dispatchEvent(new PointerEvent(name, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', button: 0, buttons: name === 'pointerup' ? 0 : 1, clientX: v.offsetX + x * v.scale, clientY: v.offsetY + y * v.scale }))
}
const drag = (w: Writer, ...pts: [number, number][]) => {
  ev(w, 'pointerdown', ...pts[0]!)
  for (const p of pts.slice(1)) ev(w, 'pointermove', ...p)
  ev(w, 'pointerup', ...pts[pts.length - 1]!)
}

test('paste needs one id per element and one per sticky child', () => {
  expect(pasteIdCount([note, child, { ...note, width: 1 }])).toBe(4)
})

test('lasso select and drag moves the note, not its children', () => {
  const w = make()
  drag(w, [80, 80], [280, 80], [280, 280], [80, 280], [80, 80])
  expect(w.selectedCount).toBe(1)
  // From the corner: a lone sticky has no resize handle, so this moves it.
  drag(w, [100, 100], [130, 120])
  expect([Math.round(els(w)[0]!.x), Math.round(els(w)[0]!.y), els(w)[0]!.width]).toEqual([130, 120, 160])
  expect(els(w)[0]!.elements).toEqual([child])
})

test('select all, nudge, copy, paste, delete and undo', () => {
  const w = make()
  w.selectAll()
  expect(w.selectedCount).toBe(1)
  expect(w.nudge(1, 0)).toBe(true)
  expect(els(w)[0]!.x).toBe(101)
  expect(w.copySelection()).toBe(true)
  expect(w.pasteClipboard()).toBe(true)
  const [a, b] = els(w)
  expect(w.selectedCount).toBe(1)
  expect(b!.id).not.toBe(a!.id)
  expect(b!.elements[0]!.id).toEqual(expect.any(String))
  expect(b!.elements[0]!.id).not.toBe('k')
  expect(b!.elements[0]!.points).toEqual(child.points)
  expect('layerId' in b!).toBe(false)
  expect(w.deleteSelection()).toBe(true)
  expect(els(w)).toHaveLength(1)
  w.undo()
  expect(els(w)[1]!.elements).toEqual(b!.elements)
})
