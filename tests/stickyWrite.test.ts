// @vitest-environment jsdom
// Writing inside a sticky note (spec/sticky.md "Writing").
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { defaultPen } from '../src/model/pen'
import { outsideRuns, stickyTextBox } from '../src/model/sticky'
import { History } from '../src/ops/history'
import { createNote } from '../src/ops/ops'
import { Writer } from '../src/ui/library/writer'

test('the page eraser path is cut where it is over a sticky', () => {
  const note = [{ x: 10, y: 0, width: 10, height: 10 }]
  expect(outsideRuns([[0, 5], [30, 5], [40, 5]], note)).toEqual([[[0, 5], [10, 5]], [[20, 5], [30, 5], [40, 5]]])
  const clear = [[0, 50], [30, 50]]
  expect(outsideRuns(clear, note)[0]).toBe(clear)
  expect(outsideRuns([[15, 5]], note)).toEqual([])
  expect(stickyTextBox(10, 160, 300)).toEqual({ x: 10, width: 150 })
  expect(stickyTextBox(150, 160, 300)).toEqual({ x: 80, width: 80 })
})

describe('Writer in a sticky', () => {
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

  type El = { id: string; type: string; x: number; y: number; width: number; text?: string; points: number[][]; elements: El[] }

  /** A page stroke (150..200, 300) hidden under a sticky at (100, 200). */
  function make() {
    const r = createNote({ title: 't', existingTitles: [], background: 'plain', orientation: 'portrait', noteId: 'n', pageId: 'p', pageRev: 'r', metaRev: 'm', orderRev: 'o', now: '2026-10-11T00:00:00.000Z', editedBy: 'x' })
    if ('error' in r) throw new Error(r.error)
    const covered = { id: 'under', type: 'stroke', tool: 'pen', color: '#000000', width: 2, usePressure: false, points: [[150, 300, 0.5, 0], [200, 300, 0.5, 10]] }
    const sticky = { id: 's', type: 'sticky', x: 100, y: 200, width: 160, height: 160, color: '#fff3a6', elements: [] }
    r.note.pages[0]!.elements.push(covered as never, sticky as never)
    const w = new Writer(new History(r.note), { writeNote: async () => {}, close: () => {} } as never, () => defaultPen, () => {}, () => 'X')
    w.attach(canvas)
    return w
  }
  const els = (w: Writer) => w.history.note.pages[0]!.elements as unknown as El[]
  const note = (w: Writer) => els(w).find((e) => e.type === 'sticky')!
  const strokes = (w: Writer) => els(w).filter((e) => e.type === 'stroke')
  const ev = (w: Writer, name: string, x: number, y: number, init: PointerEventInit = {}) => {
    const v = (w as unknown as { viewport: { scale: number; offsetX: number; offsetY: number } }).viewport
    canvas.dispatchEvent(new PointerEvent(name, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'pen', button: 0, buttons: name === 'pointerup' ? 0 : 1, clientX: v.offsetX + x * v.scale, clientY: v.offsetY + y * v.scale, ...init }))
  }
  const drag = (w: Writer, a: [number, number], b: [number, number]) => {
    ev(w, 'pointerdown', ...a)
    ev(w, 'pointermove', (a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
    ev(w, 'pointermove', ...b)
    ev(w, 'pointerup', ...b)
  }

  test('a stroke belongs to where it starts; shapes go into it, the bucket does nothing', () => {
    const w = make()
    drag(w, [120, 250], [320, 250])
    expect(strokes(w)).toHaveLength(1)
    expect(note(w).elements).toHaveLength(1)
    const pts = note(w).elements[0]!.points
    expect(pts[0]![0]).toBeCloseTo(20, 1)
    expect(pts[0]![1]).toBeCloseTo(50, 1)
    expect(pts.at(-1)![0]).toBeCloseTo(220, 1)
    w.undo()
    expect(note(w).elements).toHaveLength(0)
    w.redo()
    expect(note(w).elements).toHaveLength(1)

    drag(w, [50, 280], [300, 280])
    expect(strokes(w)).toHaveLength(2)

    w.setTool('shape')
    drag(w, [130, 320], [200, 340])
    w.setTool('fill')
    ev(w, 'pointerdown', 130, 320)
    ev(w, 'pointerup', 130, 320)
    expect(strokes(w)).toHaveLength(2)
    expect(note(w).elements).toHaveLength(2) // the shape
    expect((note(w).elements[1] as { shape?: unknown }).shape).toMatchObject({ kind: 'rect' })
  })

  test.each(['stroke', 'partial'] as const)('%s eraser: the sticky or the page, never what the sticky covers', (mode) => {
    const w = make()
    const line = (y: number, from: number, to: number) => {
      ev(w, 'pointerdown', from, y)
      for (let x = from + 10; x <= to; x += 10) ev(w, 'pointermove', x, y)
      ev(w, 'pointerup', to, y)
    }
    line(250, 120, 250)
    line(280, 50, 300)
    w.eraserMode = mode
    w.setTool('eraser')

    // From outside, across the sticky over both hidden and sticky ink: nothing there goes.
    const depth = w.history.undoDepth
    drag(w, [80, 300], [300, 300])
    expect(w.history.undoDepth).toBe(depth)

    // From outside, down over the visible page stroke only (it is covered at x 175).
    drag(w, [70, 250], [70, 300])
    expect(strokes(w).some((e) => e.id === 'under')).toBe(true)
    expect(note(w).elements).toHaveLength(1)
    expect(strokes(w)).toHaveLength(mode === 'stroke' ? 1 : 3)
    w.undo()
    expect(strokes(w)).toHaveLength(2)

    // A path that goes in and out again: one undo step, pieces with their own ids.
    ev(w, 'pointerdown', 60, 270)
    for (const [x, y] of [[60, 290], [80, 290], [300, 250], [280, 300]] as const) ev(w, 'pointermove', x, y)
    ev(w, 'pointerup', 280, 300)
    expect(new Set(els(w).map((e) => e.id)).size).toBe(els(w).length)
    expect(note(w).elements).toHaveLength(1)
    expect(w.history.undoDepth).toBe(depth + 1)
    w.undo()
    expect(strokes(w)).toHaveLength(2)

    // From the body: only the sticky's ink, though page ink lies under it.
    drag(w, [175, 240], [175, 320])
    expect(note(w).elements).toHaveLength(mode === 'stroke' ? 0 : 2)
    expect(strokes(w)).toHaveLength(2)
    w.undo()
    expect(note(w).elements).toHaveLength(1)
  })

  test('a text box goes into the sticky, is edited there, and goes with it', () => {
    const w = make()
    w.setTool('text')
    const tap = (x: number, y: number) => {
      ev(w, 'pointerdown', x, y)
      ev(w, 'pointerup', x, y)
    }
    tap(130, 320)
    w.editInput('hi', 2, 2)
    w.commitEdit()
    const box = note(w).elements[0]!
    expect([box.type, box.text, box.width].join()).toBe('text,hi,130')
    expect(box.x).toBeCloseTo(30, 1)
    expect(els(w).some((e) => e.type === 'text')).toBe(false)

    tap(133, 325)
    w.editInput('yo', 2, 2)
    w.commitEdit()
    expect(note(w).elements.map((e) => e.text)).toEqual(['yo'])
    tap(133, 325)
    w.editInput('', 0, 0)
    w.commitEdit()
    expect(note(w).elements).toHaveLength(0)
    w.undo()

    expect(w.stickyOp({ op: 'editSticky', pageId: 'p', stickyId: 's', x: 300 })).toBe(true)
    expect(note(w).elements[0]!.x).toBeCloseTo(30, 1)
  })

  test('input into a sticky that goes away is dropped', () => {
    const w = make()
    ev(w, 'pointerdown', 120, 250)
    ev(w, 'pointermove', 200, 250)
    w.history.doOp({ op: 'removeStroke', pageId: 'p', strokeId: 's' }, { rev: 'r2', now: '2026-10-11T00:00:01.000Z', editedBy: 'x' })
    ev(w, 'pointerup', 200, 250)
    expect(els(w).map((e) => e.id)).toEqual(['under'])
  })
})
