// @vitest-environment jsdom
// Story 33.5: the canvas screen has no page UI and a PNG item; a readOnly note is never written back.
import 'fake-indexeddb/auto'
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, test } from 'vitest'
import type { Note } from '../src/model/note'
import { createCanvas } from '../src/ops/ops'
import { clearSessionHistories } from '../src/ops/sessionHistories'
import { deleteNoteDatabase } from '../src/storage/noteDb'
import { type NoteStore, openNoteStore } from '../src/storage/noteStore'
import { savesSettled } from '../src/storage/saveQueue'
import { NoteEditor } from '../src/ui/library/NoteEditor'
import { createPenDetected } from '../src/storage/penDetected'
import { createViewMode } from '../src/storage/viewMode'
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
beforeEach(() => clearSessionHistories())
afterEach(async () => {
  m?.unmount()
  m = undefined
  await savesSettled()
  stores.forEach((s) => s.close())
  stores = []
  location.hash = ''
  await deleteNoteDatabase()
})

const canvasNote = (kind?: string): Note => {
  const r = createCanvas({ title: 'c', existingTitles: [], width: 400, height: 300, background: 'transparent', noteId: NID, pageId: PA, pageRev: 'r1', metaRev: 'm1', orderRev: 'o1', now: '2026-01-01T00:00:00.000Z', editedBy: 'x' })
  if (!('note' in r)) throw new Error(r.error)
  if (kind) (r.note.meta as { kind?: string }).kind = kind
  return r.note
}
async function mount(note: Note) {
  const s = openNoteStore()
  await s.writeNote(note)
  s.close()
  const st = { getItem: () => null, setItem: () => {} }
  m = mountUi(createElement(NoteEditor, { noteId: NID, openStore, viewModeStore: createViewMode(st), penDetectedStore: createPenDetected(st) }), 'en')
  await settle()
  await settle()
}
const label = (l: string) => m!.q(`[aria-label="${l}"]`)

test('a canvas has no page buttons; the menu offers Export PNG and no Print', async () => {
  await mount(canvasNote())
  expect(m!.q('canvas.editor-canvas')).not.toBeNull()
  expect(label('Pages')).toBeNull()
  expect(m!.q('.add-page-edge')).toBeNull()
  expect(m!.q('.turn-edge')).toBeNull()
  act(() => void label('More')!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  const items = m!.qa('[role=menuitem]').map((x) => x.textContent)
  expect(items).toContain('Export PNG')
  expect(items).not.toContain('Print')
  act(() => void [...m!.qa('[role=menuitem]')].find((x) => x.textContent === 'Export PNG')!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  await settle()
  expect(m!.q('[role=dialog]')?.textContent).toContain('Include background')
})

test('an unknown kind is view only: a stroke is not saved', async () => {
  await mount(canvasNote('hologram'))
  const c = m!.q<HTMLCanvasElement>('canvas.editor-canvas')!
  const fire = (n: string, x: number) => act(() => void c.dispatchEvent(new PointerEvent(n, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'pen', clientX: x, clientY: 100, pressure: 0.5, button: 0, buttons: 1 })))
  fire('pointerdown', 50)
  fire('pointermove', 80)
  fire('pointerup', 90)
  await settle()
  await savesSettled()
  const s = openNoteStore()
  const r = await s.loadNote(NID)
  s.close()
  expect(r!.note!.pages[0]!.elements).toHaveLength(0)
})

test('two-finger twist turns a canvas and Reset rotation puts it upright', async () => {
  await mount(canvasNote())
  expect(label('Reset rotation')).toBeNull()
  const cv = m!.q('canvas.editor-canvas')!
  let clock = 1000
  const fire = (name: string, id: number, x: number, y: number) => {
    const e = new PointerEvent(name, { bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', clientX: x, clientY: y, button: 0, buttons: name === 'pointerup' ? 0 : 1 })
    Object.defineProperty(e, 'timeStamp', { value: (clock += 10) })
    act(() => void cv.dispatchEvent(e))
  }
  fire('pointerdown', 1, 340, 300)
  fire('pointerdown', 2, 460, 300)
  for (let k = 1; k <= 10; k++) {
    const a = k * 0.15
    fire('pointermove', 1, 400 - 60 * Math.cos(a), 300 - 60 * Math.sin(a))
    fire('pointermove', 2, 400 + 60 * Math.cos(a), 300 + 60 * Math.sin(a))
  }
  fire('pointerup', 1, 340, 300)
  fire('pointerup', 2, 460, 300)
  await settle()
  expect(label('Reset rotation')).not.toBeNull()
  act(() => void (label('Reset rotation') as HTMLElement).click())
  await settle()
  expect(label('Reset rotation')).toBeNull()
})

test('layers are a canvas feature: the button opens a panel with a thumbnail column and a bubble for the settings; a note has no button (Epic 54)', async () => {
  await mount(canvasNote())
  const btn = m!.q<HTMLElement>('button[aria-label="Layers"]')
  expect(btn).not.toBeNull()
  act(() => void btn!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  await settle()
  const panel = m!.q('.layer-panel')!
  expect(panel).not.toBeNull()
  expect(panel.querySelector('[title="Move up"], [title="Move down"]')).toBeNull()
  expect(panel.querySelector('.layer-opacity')).toBeNull() // the settings are in the bubble
  expect(panel.querySelector('.layer-pct')!.textContent).toBe('100') // the number only
  expect(panel.querySelector('.layer-bubble')).toBeNull()
  act(() => void panel.querySelector<HTMLElement>('.layer-pick')!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  expect(m!.q('.layer-panel .layer-bubble .layer-opacity')).not.toBeNull()
  expect(m!.q('.layer-panel .layer-bubble .layer-opacity-num')).not.toBeNull()
  expect(m!.q('.pen-popover-scrim')).toBeNull() // not modal: nothing dims the canvas
})

test('a note has no layer button', async () => {
  const r = createCanvas({ title: 'n', existingTitles: [], width: 400, height: 300, background: 'transparent', noteId: NID, pageId: PA, pageRev: 'r1', metaRev: 'm1', orderRev: 'o1', now: '2026-01-01T00:00:00.000Z', editedBy: 'x' })
  if (!('note' in r)) throw new Error(r.error)
  delete (r.note.meta as { kind?: string }).kind // a plain note
  await mount(r.note)
  expect(m!.q('button[aria-label="Layers"]')).toBeNull()
})
