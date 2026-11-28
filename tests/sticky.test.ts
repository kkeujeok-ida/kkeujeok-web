// @vitest-environment jsdom
// Sticky notes on screen (spec/sticky.md "Editing").
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { stickyCreateAt, stickyDrag, stickyHit, type StickyPart } from '../src/model/sticky'
import { defaultPen } from '../src/model/pen'
import { History } from '../src/ops/history'
import { createNote } from '../src/ops/ops'
import { Writer } from '../src/ui/library/writer'

test('create position is centred and kept inside the page', () => {
  expect(stickyCreateAt(300, 400, 600, 800)).toEqual({ x: 220, y: 320, width: 160, height: 160 })
  expect(stickyCreateAt(0, 0, 600, 800)).toMatchObject({ x: 0, y: 0 })
  expect(stickyCreateAt(600, 800, 600, 800)).toMatchObject({ x: 440, y: 640 })
})

test('move and resize stay in the page, at least 80', () => {
  const r = { x: 100, y: 100, width: 160, height: 160 }
  const drag = (p: StickyPart, dx: number, dy: number) => Object.values(stickyDrag(r, p, dx, dy, 600, 800))
  expect(drag('band', -500, 900)).toEqual([0, 640, 160, 160])
  expect(drag('bottomRight', -500, -500)).toEqual([100, 100, 80, 80])
  expect(drag('topLeft', 500, 500)).toEqual([180, 180, 80, 80])
  expect(drag('topRight', 900, -900)).toEqual([100, 0, 500, 260])
  expect(drag('bottomLeft', -900, 0)).toEqual([0, 100, 260, 160])
})

test('hit test: top note first, ⋯ before a corner, body, malformed', () => {
  const s = (id: string, x: number, width = 160) => ({ id, type: 'sticky', x, y: 0, width, height: 160, color: '#ffffff', elements: [] })
  const els = [s('under', 0), s('top', 100), s('bad', 0, 10)]
  const at = (x: number, y: number) => {
    const h = stickyHit(els, x, y, 16)
    return h && [h.sticky.id, h.part]
  }
  expect(at(120, 11)).toEqual(['top', 'band'])
  expect(at(120, 12)).toEqual(['top', 'body'])
  expect(at(250, 8)).toEqual(['top', 'more'])
  expect(at(270, -10)).toEqual(['top', 'topRight'])
  expect(at(180, 80)).toEqual(['top', 'body'])
  expect(at(50, 80)).toEqual(['under', 'body'])
  expect(at(400, 80)).toBeNull()
})

describe('Writer sticky', () => {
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

  function make() {
    const r = createNote({ title: 't', existingTitles: [], background: 'plain', orientation: 'portrait', noteId: 'n', pageId: 'p', pageRev: 'r', metaRev: 'm', orderRev: 'o', now: '2026-10-11T00:00:00.000Z', editedBy: 'x' })
    if ('error' in r) throw new Error(r.error)
    const w = new Writer(new History(r.note), { writeNote: async () => {}, close: () => {} } as never, () => defaultPen, () => {}, () => 'X')
    w.attach(canvas)
    w.setTool('sticky')
    return w
  }
  const notes = (w: Writer) => w.history.note.pages[0]!.elements as unknown as { type: string; x: number; y: number; width: number; height: number; color: string; id: string }[]
  const place = (w: Writer) => {
    const s = notes(w)[0]!
    return [s.x, s.y, s.width, s.height].map(Math.round)
  }
  /** Client coordinates of page point (x, y). */
  const client = (w: Writer, x: number, y: number) => {
    const v = (w as unknown as { viewport: { scale: number; offsetX: number; offsetY: number } }).viewport
    return { clientX: v.offsetX + x * v.scale, clientY: v.offsetY + y * v.scale }
  }
  const ev = (w: Writer, name: string, x: number, y: number, init: PointerEventInit = {}) =>
    canvas.dispatchEvent(new PointerEvent(name, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', button: 0, buttons: name === 'pointerup' ? 0 : 1, ...client(w, x, y), ...init }))
  const tap = (w: Writer, x: number, y: number, init: PointerEventInit = {}) => {
    ev(w, 'pointerdown', x, y, init)
    ev(w, 'pointerup', x, y, init)
  }
  const drag = (w: Writer, a: [number, number], b: [number, number], init: PointerEventInit = {}) => {
    ev(w, 'pointerdown', ...a, init)
    ev(w, 'pointermove', ...b, init)
    ev(w, 'pointerup', ...b, init)
  }

  test('create, body drag, move with the pen, resize, ⋯, color, delete, undo', () => {
    const w = make()
    tap(w, 300, 400)
    expect(notes(w)).toHaveLength(1)
    expect(place(w)).toEqual([220, 320, 160, 160])
    expect(notes(w)[0]!.color).toBe('#fff3a6')

    drag(w, [300, 420], [340, 460])
    expect(notes(w)).toHaveLength(1)
    expect(place(w)).toEqual([220, 320, 160, 160])

    w.setTool('pen')
    drag(w, [260, 330], [270, 350], { pointerType: 'pen' })
    expect(notes(w)).toHaveLength(1) // no stroke
    expect(place(w)).toEqual([230, 340, 160, 160])
    w.undo()
    expect(place(w)).toEqual([220, 320, 160, 160])

    drag(w, [380, 480], [200, 300])
    expect(place(w)).toEqual([220, 320, 80, 80])
    w.undo()

    const depth = w.history.undoDepth
    let menu = ''
    w.onStickyMenu = (_p, id) => (menu = id)
    tap(w, 362, 332) // ⋯
    drag(w, [260, 330], [261, 330]) // jitter
    expect(menu).toBe(notes(w)[0]!.id)
    expect(w.history.undoDepth).toBe(depth)

    const at = { pageId: 'p', stickyId: menu }
    expect(w.stickyOp({ op: 'editSticky', ...at, color: '#c5e3ff' })).toBe(true)
    expect(w.stickyOp({ op: 'removeStroke', pageId: 'p', strokeId: menu })).toBe(true)
    expect(notes(w)).toHaveLength(0)
    w.undo()
    w.undo()
    expect(notes(w)[0]!.color).toBe('#fff3a6')
  })

  test('cancel changes nothing; a pen-only finger works the band; two fingers make nothing', () => {
    const w = make()
    w.penOnly = true
    const finger = { pointerType: 'touch' }
    tap(w, 0, 0, finger)
    expect(place(w)).toEqual([0, 0, 160, 160])
    ev(w, 'pointerdown', 60, 10, finger)
    ev(w, 'pointermove', 200, 200, finger)
    ev(w, 'pointercancel', 200, 200, finger)
    expect(place(w)).toEqual([0, 0, 160, 160])
    drag(w, [60, 10], [160, 110], finger)
    expect(place(w)).toEqual([100, 100, 160, 160])
    ev(w, 'pointerdown', 400, 500, finger)
    ev(w, 'pointerdown', 450, 550, { ...finger, pointerId: 2 })
    ev(w, 'pointerup', 450, 550, { ...finger, pointerId: 2 })
    ev(w, 'pointerup', 400, 500, finger)
    expect(notes(w)).toHaveLength(1)
  })

  test('read-only, lasso and laser leave the note alone', () => {
    const w = make()
    tap(w, 300, 400)
    for (const set of [() => w.setTool('lasso'), () => w.setTool('laser'), () => (w.setTool('pen'), (w.readOnly = true))]) {
      set()
      drag(w, [260, 330], [300, 380])
      expect(place(w)).toEqual([220, 320, 160, 160])
    }
    expect(w.stickyOp({ op: 'removeStroke', pageId: 'p', strokeId: notes(w)[0]!.id })).toBe(false)
  })
})
