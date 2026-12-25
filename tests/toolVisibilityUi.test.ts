// @vitest-environment jsdom
// Tool visibility in the web UI (spec/tool-visibility.md, story 63.3). The rules themselves are in the fixtures.
import 'fake-indexeddb/auto'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'
import ko from '../src/i18n/ko.json'
import { I18nContext, createI18n } from '../src/i18n'
import { defaultPen, defaultPenSlots } from '../src/model/pen'
import { createNote } from '../src/ops/ops'
import { deleteNoteDatabase } from '../src/storage/noteDb'
import { openNoteStore } from '../src/storage/noteStore'
import { createPenSlots } from '../src/storage/penSlots'
import { savesSettled } from '../src/storage/saveQueue'
import { getToolsOff, readToolsOff, setToolsOff } from '../src/storage/toolsOff'
import { DrawingPuck } from '../src/ui/library/DrawingPuck'
import { NoteEditor } from '../src/ui/library/NoteEditor'
import type { PuckApi } from '../src/ui/library/PuckMenu'
import { ToolVisibilityEditor } from '../src/ui/ToolVisibilityEditor'
import { fakeLocks } from './helpers'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
;(globalThis as { Path2D?: unknown }).Path2D = class {
  moveTo() {}
  lineTo() {}
  quadraticCurveTo() {}
  closePath() {}
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: () => () => {}, set: () => true })) as never

let host: HTMLElement
let root: Root
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 80))))
const q = <T extends Element = HTMLElement>(sel: string) => host.querySelector<T>(sel)
const slotKinds = () => [...host.querySelectorAll<HTMLElement>('[data-slot]')].map((e) => Number(e.dataset.slot))
const checked = () => q('[data-slot][aria-checked="true"]')?.dataset.slot
const press = (el: Element, key: string) => act(() => void el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
const render = (el: ReturnType<typeof createElement>) =>
  act(() => root.render(createElement(I18nContext.Provider, { value: createI18n({ navigatorLanguage: 'ko', storage: { getItem: () => null, setItem: () => {} } }) }, el)))

beforeEach(() => {
  localStorage.clear()
  setToolsOff([])
  fakeLocks()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  act(() => root.unmount())
  await savesSettled()
  host.remove()
  await deleteNoteDatabase()
})

test('junk or blocked storage: every tool is on', () => {
  expect(readToolsOff({ getItem: () => '{', setItem: () => {} })).toEqual([])
  expect(
    readToolsOff({
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {},
    }),
  ).toEqual([])
})

test('settings: 21 switches; the only pen kind on cannot be turned off and says why', () => {
  setToolsOff(['highlighter', 'fountain', 'pencil', 'tape', 'marker', 'airbrush', 'paintbrush', 'watercolor', 'crayon', 'charcoal', 'spray', 'future'])
  render(createElement(ToolVisibilityEditor))
  expect(host.querySelectorAll('[role="switch"]')).toHaveLength(21)
  const pen = q<HTMLInputElement>('[data-tool-switch="pen"]')!
  expect(pen.getAttribute('aria-disabled')).toBe('true')
  expect(document.getElementById(pen.getAttribute('aria-describedby')!)!.textContent).toContain('하나 이상')
  act(() => pen.click())
  expect(pen.checked).toBe(true)
  act(() => q<HTMLInputElement>('[data-tool-switch="lasso"]')!.click())
  expect(getToolsOff()).toContain('lasso')
  expect(getToolsOff()).toContain('future') // an unknown id is kept
})

test('editor: hidden slots and tools, selection fix, digits, added slot, restore', async () => {
  const r = createNote({ title: 'n', existingTitles: [], background: 'lined', orientation: 'portrait', noteId: 'n1', pageId: 'p', pageRev: 'r', metaRev: 'm', orderRev: 'o', now: '2026-10-11T00:00:00.000Z', editedBy: 'x' })
  if ('error' in r) throw new Error(r.error)
  const store = openNoteStore()
  await store.writeNote(r.note)
  store.close()
  const pens = createPenSlots()
  pens.write(defaultPenSlots) // pen, pen, highlighter
  render(createElement(NoteEditor, { noteId: 'n1', penStore: pens }))
  await settle()
  await settle()
  const canvas = q<HTMLCanvasElement>('canvas.editor-canvas')!

  // The ⋯ panel sets the tool area; the toolbar follows at once.
  act(() => q('[aria-label="더 보기"]')!.click())
  act(() => [...host.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => e.textContent === ko['settings.toolVisibility'])!.click())
  act(() => q('.tool-panel input[value="popup"]')!.click())
  expect(q('[data-tool="lasso"]')).toBeNull()
  act(() => q('.tool-panel input[value="inline"]')!.click())
  expect(q('[data-tool="lasso"]')).not.toBeNull()
  press(q('.tool-panel')!, 'Escape')

  act(() => setToolsOff(['pen', 'lasso']))
  expect(slotKinds()).toEqual([2]) // the real index
  expect(checked()).toBe('2')
  expect(q('[data-tool="lasso"]')).toBeNull()
  canvas.focus()
  press(canvas, 'l')
  expect(q('[data-tool="eraser"]')!.getAttribute('aria-pressed')).toBe('false')
  expect(checked()).toBe('2') // still writing with the pen
  press(canvas, 'e')
  expect(q('[data-tool="eraser"]')!.getAttribute('aria-pressed')).toBe('true')
  act(() => setToolsOff(['pen', 'eraser'])) // the current mode turned off
  expect(checked()).toBe('2')
  press(canvas, '1') // the first shown slot
  expect(checked()).toBe('2')

  act(() => setToolsOff(['pen', 'highlighter']))
  expect(slotKinds()).toEqual([3])
  expect(checked()).toBe('3')
  expect(createPenSlots().read()[3]).toMatchObject({ tool: 'fountain', width: 1.5 })

  act(() => setToolsOff([]))
  expect(slotKinds()).toEqual([0, 1, 2, 3])
  expect(pens.read().slice(0, 3)).toEqual(defaultPenSlots)
})

test('puck menu: a tool that is off is left out; the arrows skip it', () => {
  setToolsOff(['eraser', 'pick', 'brush']) // "brush" is no tool id: the item stays
  const api: PuckApi = { current: 'brush', enabled: () => true, apply: () => false, get: () => null, set: () => {} }
  render(createElement(DrawingPuck, { tool: 'pen', pen: defaultPen, opacity: 1, api }))
  press(q('.drawing-puck')!, 'Enter')
  const ids = [...host.querySelectorAll<HTMLElement>('.puck-item')].map((e) => e.dataset.id)
  expect(ids).toEqual(['brush', 'fill', 'shape', 'lasso', 'color', 'size', 'opacity', 'undo', 'redo'])
  press(document.activeElement!, 'ArrowRight')
  expect((document.activeElement as HTMLElement).dataset.id).toBe('fill')
})
