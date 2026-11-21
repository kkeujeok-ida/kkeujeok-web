// @vitest-environment jsdom
// Stories 48.4 / 49.3: the editor's finger gestures follow the bindings; one-finger double tap fits the view.
import 'fake-indexeddb/auto'
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { gesturesResolve } from '../src/model/gestures'
import type { Note } from '../src/model/note'
import { createCanvas } from '../src/ops/ops'
import { clearSessionHistories } from '../src/ops/sessionHistories'
import { setGestures } from '../src/storage/gestures'
import { deleteNoteDatabase } from '../src/storage/noteDb'
import { type NoteStore, openNoteStore } from '../src/storage/noteStore'
import { savesSettled } from '../src/storage/saveQueue'
import { createPenDetected } from '../src/storage/penDetected'
import { sharedPenSlots } from '../src/storage/penSlots'
import { createViewMode } from '../src/storage/viewMode'
import { NoteEditor } from '../src/ui/library/NoteEditor'
import { type Mounted, mountUi } from './syncUiHarness'
import { NID, PA } from './uploadHarness'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const ctxProxy = new Proxy({}, { get: (_t, k) => (typeof k === 'string' ? () => {} : undefined), set: () => true })
HTMLCanvasElement.prototype.getContext = (() => ctxProxy) as never
HTMLCanvasElement.prototype.getBoundingClientRect = (() => ({ width: 800, height: 600, top: 0, left: 0, right: 800, bottom: 600, x: 0, y: 0, toJSON() {} })) as never

let m: Mounted | undefined
let stores: NoteStore[] = []
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 40))))
const openStore = () => {
  const s = openNoteStore()
  stores.push(s)
  return s
}
beforeEach(() => {
  clearSessionHistories()
  localStorage.clear()
  setGestures(gesturesResolve(null))
})
afterEach(async () => {
  m?.unmount()
  m = undefined
  await savesSettled()
  stores.forEach((s) => s.close())
  stores = []
  location.hash = ''
  await deleteNoteDatabase()
})

async function mount(penDetected: boolean) {
  const r = createCanvas({ title: 'c', existingTitles: [], width: 400, height: 300, background: 'transparent', noteId: NID, pageId: PA, pageRev: 'r1', metaRev: 'm1', orderRev: 'o1', now: '2026-01-01T00:00:00.000Z', editedBy: 'x' })
  if (!('note' in r)) throw new Error(r.error)
  const s = openNoteStore()
  await s.writeNote(r.note as Note)
  s.close()
  const st = { getItem: () => (penDetected ? JSON.stringify({ detected: true }) : null), setItem: () => {} }
  m = mountUi(createElement(NoteEditor, { noteId: NID, openStore, viewModeStore: createViewMode(st), penDetectedStore: createPenDetected(st) }), 'en')
  await settle()
  await settle()
}
const label = (l: string) => m!.q(`[aria-label="${l}"]`)
let clock = 1000
const fire = (name: string, id: number, x: number, y: number) => {
  const e = new PointerEvent(name, { bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', clientX: x, clientY: y, button: 0, buttons: name === 'pointerup' ? 0 : 1 })
  Object.defineProperty(e, 'timeStamp', { value: (clock += 10) })
  act(() => void m!.q('canvas.editor-canvas')!.dispatchEvent(e))
}
const twist = () => {
  fire('pointerdown', 1, 340, 300)
  fire('pointerdown', 2, 460, 300)
  for (let k = 1; k <= 10; k++) {
    const a = k * 0.15
    fire('pointermove', 1, 400 - 60 * Math.cos(a), 300 - 60 * Math.sin(a))
    fire('pointermove', 2, 400 + 60 * Math.cos(a), 300 + 60 * Math.sin(a))
  }
  fire('pointerup', 1, 340, 300)
  fire('pointerup', 2, 460, 300)
}

test('three fingers up grow the pen width live with text under the toolbar; written at the end', async () => {
  await mount(false)
  const before = sharedPenSlots().read()[0]!.width
  for (const id of [1, 2, 3]) fire('pointerdown', id, 300 + id * 40, 400)
  for (const dy of [-40, -90, -150]) for (const id of [1, 2, 3]) fire('pointermove', id, 300 + id * 40, 400 + dy)
  expect(m!.q('.gesture-value')?.textContent).toBe('5.9 pt') // the axis locks at a mean of -26.7 px; 123.3 px more: 2 + 123.3/300 * 9.5
  expect(sharedPenSlots().read()[0]!.width).toBe(before) // not written during the gesture
  for (const id of [1, 2, 3]) fire('pointerup', id, 300 + id * 40, 250)
  expect(sharedPenSlots().read()[0]!.width).toBe(5.9)
  await act(async () => void (await new Promise((r) => setTimeout(r, 700))))
  expect(m!.q('.gesture-value')).toBeNull() // gone about 600 ms after the touch
})

test('a gesture bound to none does nothing; opacity moves the pen opacity', async () => {
  setGestures({ ...gesturesResolve(null), threeVertical: 'none', fourVertical: 'opacity' })
  await mount(false)
  for (const id of [1, 2, 3]) fire('pointerdown', id, 300 + id * 40, 400)
  for (const id of [1, 2, 3]) fire('pointermove', id, 300 + id * 40, 250)
  expect(m!.q('.gesture-value')).toBeNull()
  for (const id of [1, 2, 3]) fire('pointerup', id, 300 + id * 40, 250)
  for (const id of [1, 2, 3, 4]) fire('pointerdown', id, 300 + id * 40, 400)
  for (const id of [1, 2, 3, 4]) fire('pointermove', id, 300 + id * 40, 460)
  expect(m!.q('.gesture-value')?.textContent).toBe('91%') // locks at a mean of 30 px; 30 px more: 1 - 30/300 * 0.95
  for (const id of [1, 2, 3, 4]) fire('pointerup', id, 300 + id * 40, 460)
  expect(sharedPenSlots().read()[0]!.brush).toEqual({ opacity: 0.91 })
})

test('two-finger twist is unchanged by the bindings; double tap puts a turned canvas upright (penOnly)', async () => {
  await mount(true)
  twist()
  await settle()
  expect(label('Reset rotation')).not.toBeNull()
  fire('pointerdown', 5, 200, 200)
  fire('pointerup', 5, 200, 200)
  fire('pointerdown', 6, 204, 198)
  fire('pointerup', 6, 204, 198)
  await settle()
  expect(label('Reset rotation')).toBeNull()
})

test('a double tap is ignored when a finger writes, or when the taps are too far apart', async () => {
  await mount(false)
  twist()
  await settle()
  fire('pointerdown', 5, 200, 200)
  fire('pointerup', 5, 200, 200)
  fire('pointerdown', 6, 200, 200)
  fire('pointerup', 6, 200, 200)
  await settle()
  expect(label('Reset rotation')).not.toBeNull()
  m!.unmount()
  await mount(true)
  twist()
  await settle()
  fire('pointerdown', 5, 200, 200)
  fire('pointerup', 5, 200, 200)
  fire('pointerdown', 6, 300, 200)
  fire('pointerup', 6, 300, 200)
  await settle()
  expect(label('Reset rotation')).not.toBeNull()
})
