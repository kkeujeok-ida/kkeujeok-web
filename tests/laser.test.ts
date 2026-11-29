// @vitest-environment jsdom
// The laser pointer (spec/laser.md).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { gesturesDoubleTap } from '../src/model/gestures'
import { defaultPen } from '../src/model/pen'
import { History } from '../src/ops/history'
import { createNote } from '../src/ops/ops'
import { LASER_KEY, createLaserSettings } from '../src/storage/laserSettings'
import { Writer } from '../src/ui/library/writer'

describe('laser settings', () => {
  const store = (raw: string) => {
    const m = new Map([[LASER_KEY, raw]])
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
  }
  test.each(['not json', 'null', '{"mode":"beam","color":"toString"}', '{}'])('%s is tracker and red', (raw) => {
    expect(createLaserSettings(store(raw)).read()).toEqual({ mode: 'tracker', color: 'red' })
  })
  test('a write persists', () => {
    const s = store('{}')
    createLaserSettings(s).write({ mode: 'pointer', color: 'blue' })
    expect(createLaserSettings(s).read()).toEqual({ mode: 'pointer', color: 'blue' })
  })
})

test('two taps with the laser do not fit width', () => {
  const at = { x: 0, y: 0 }
  expect(gesturesDoubleTap({ first: { ...at, up: 0 }, second: { ...at, down: 100 }, kind: 'touch', fingers: 1, fingerWrites: false, tool: 'laser', onTarget: false })).toEqual({ fire: false })
})

describe('Writer laser', () => {
  const proto = HTMLCanvasElement.prototype
  const origRect = proto.getBoundingClientRect
  const origCtx = proto.getContext
  let canvas: HTMLCanvasElement
  let saves = 0

  beforeEach(() => {
    vi.useFakeTimers()
    saves = 0
    proto.getBoundingClientRect = () => ({ width: 595, height: 842, left: 0, top: 0, right: 595, bottom: 842, x: 0, y: 0, toJSON() {} }) as DOMRect
    proto.getContext = (() => new Proxy({}, { get: (_t, k) => (k === 'canvas' ? undefined : () => undefined) })) as never
    canvas = document.createElement('canvas')
    document.body.append(canvas)
  })
  afterEach(() => {
    vi.useRealTimers()
    proto.getBoundingClientRect = origRect
    proto.getContext = origCtx
    canvas.remove()
  })

  function make() {
    const r = createNote({ title: 't', existingTitles: [], background: 'plain', orientation: 'portrait', noteId: 'n', pageId: 'p', pageRev: 'r', metaRev: 'm', orderRev: 'o', now: '2026-10-11T00:00:00.000Z', editedBy: 'x' })
    if ('error' in r) throw new Error(r.error)
    const w = new Writer(new History(r.note), { writeNote: async () => void saves++, close: () => {} } as never, () => defaultPen, () => {}, () => 'X')
    w.attach(canvas)
    w.setTool('laser')
    return w
  }
  const ev = (name: string, init: PointerEventInit = {}) =>
    canvas.dispatchEvent(new PointerEvent(name, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', clientX: 100, clientY: 100, button: 0, buttons: name === 'pointerup' ? 0 : 1, ...init }))
  const drag = (init: PointerEventInit = {}) => {
    ev('pointerdown', init)
    ev('pointermove', { ...init, clientX: 200, clientY: 150 })
  }
  const up = (init: PointerEventInit = {}) => ev('pointerup', { ...init, clientX: 200, clientY: 150 })
  const untouched = (w: Writer) => {
    expect(w.history.note.pages[0]!.elements).toHaveLength(0)
    expect(w.history.undoDepth).toBe(0)
    expect(saves).toBe(0)
  }

  test('tracker: trails stay, fade together after the last release, the note is untouched', () => {
    const w = make()
    drag()
    up()
    vi.advanceTimersByTime(450)
    expect(w.laser.opacity).toBe(1) // held
    vi.advanceTimersByTime(300)
    expect(w.laser.opacity).toBeLessThan(1)
    drag()
    expect(w.laser.opacity).toBe(1)
    expect(w.laser.strokes).toHaveLength(2)
    up()
    vi.advanceTimersByTime(900)
    expect(w.laser.strokes).toHaveLength(2)
    vi.advanceTimersByTime(200)
    expect(w.laser.strokes).toHaveLength(0)
    untouched(w)
  })

  test('pointer mode shows one spot and nothing after release', () => {
    const w = make()
    w.laserSettings = { mode: 'pointer', color: 'blue' }
    drag()
    expect(w.laser.strokes[0]!.points).toHaveLength(1)
    up()
    expect(w.laser.strokes).toHaveLength(0)
  })

  test('hover shows nothing', () => {
    const w = make()
    ev('pointermove', { buttons: 0 })
    ev('pointerdown', { pointerType: 'pen', button: 2, buttons: 2 })
    expect(w.laser.strokes).toHaveLength(0)
  })

  test('read-only, a finger with pen-only and a pen button all point', () => {
    const w = make()
    w.readOnly = true
    drag()
    expect(w.laser.strokes).toHaveLength(1)
    ev('pointercancel')
    expect(w.laser.strokes).toHaveLength(0)
    w.readOnly = false
    w.penOnly = true
    drag({ pointerType: 'touch' })
    expect(w.laser.strokes).toHaveLength(1)
    up({ pointerType: 'touch' })
    drag({ pointerType: 'pen', buttons: 3 })
    expect(w.laser.pointer).toBe(1)
    up({ pointerType: 'pen' })
    untouched(w)
  })

  test('a late second finger with pen-only drops the mark; a tool change clears all', () => {
    const w = make()
    w.penOnly = true
    drag({ pointerType: 'touch' })
    vi.advanceTimersByTime(1000)
    ev('pointerdown', { pointerType: 'touch', pointerId: 2, clientX: 300 })
    expect(w.laser.strokes).toHaveLength(0)
    ev('pointerup', { pointerType: 'touch', pointerId: 2 })
    up({ pointerType: 'touch' })
    drag()
    up()
    w.setTool('pen')
    expect(w.laser.strokes).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})
