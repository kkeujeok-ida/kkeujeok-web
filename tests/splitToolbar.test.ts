// @vitest-environment jsdom
// The split toolbar (spec/toolbar-split.md): its store and the cells and popups on the bar.
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { I18nContext, createI18n } from '../src/i18n'
import { splitApply, splitPatch, type SplitOp, type SplitState } from '../src/model/penSplit'
import { createSplitPens } from '../src/storage/splitPens'
import { PenToolbar } from '../src/ui/library/PenToolbar'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const palette = () => ({ pen: ['#000000', '#2f9e44', '#1971c2'], highlighter: ['#ffe066', '#8ce99a', '#74c0fc'] })
const memory = () => {
  const m = new Map<string, string>()
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
}

test('each pen keeps color, width and opacity over a reload; the slots are not touched', () => {
  const storage = memory()
  const store = createSplitPens(storage, palette)
  let s = store.read()
  for (const op of [{ type: 'selectColor', index: 2 }, { type: 'setOpacity', value: 0.6 }] as SplitOp[]) s = splitApply(s, op)
  store.write(s)
  // A width gesture writes `width` on the slot list: the selected cell takes it.
  store.slots.write(store.slots.read().map((p, i) => (i === 0 ? { ...p, width: 3.3 } : p)))
  const pen = createSplitPens(storage, palette).read().pens[0]!
  expect(pen).toMatchObject({ color: '#1971c2', width: 3.3, widths: [1, 3.3, 4], brush: { opacity: 0.6 } })
  expect([...storage.m.keys()]).toEqual(['kkeujeok.splitPens'])
  // A preset changes the kind and brush, never color or width cells.
  expect(splitPatch(store.read(), { tool: 'pen', width: 9, usePressure: false }).pens[0]).toMatchObject({ width: 3.3, usePressure: false })
})

test('cells: pick, edit the selected one, delete a color, opacity, add a pen', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  let state!: SplitState
  const noop = () => {}
  const Harness = () => {
    const [s, set] = useState(() => createSplitPens(memory(), palette).read())
    state = s
    return createElement(PenToolbar, { pens: s.pens, selected: s.selected, onSelect: noop, onEdit: noop, onAdd: noop, onMove: noop, tool: 'pen', onToolChange: noop, onShapeEdit: noop, onFillEdit: noop, onLaserEdit: noop, eraserMode: 'stroke', onEraserEdit: noop, split: { colors: s.colors, onOp: (op) => set((x) => splitApply(x, op)) } })
  }
  act(() => root.render(createElement(I18nContext.Provider, { value: createI18n({ navigatorLanguage: 'en' }) }, createElement(Harness))))
  const $ = <T extends HTMLElement = HTMLButtonElement>(q: string) => document.querySelector<T>(q)!
  const click = (q: string) => act(() => $(q).click())
  const colors = () => document.querySelectorAll('.split-color')

  click('.split-color[aria-label="Color 2, Green"]')
  expect(state.pens[0]!.color).toBe('#2f9e44')
  expect($('.split-popover')).toBeNull()
  click('.split-color[aria-pressed="true"]')
  click('.split-popover .pen-popover-delete')
  expect(colors()).toHaveLength(2)
  expect($('.split-popover')).toBeNull()
  click('.split-color[aria-pressed="true"]')
  click('.split-popover .pen-popover-delete')
  await act(() => new Promise((r) => requestAnimationFrame(() => r(undefined))))
  expect(document.activeElement?.classList.contains('split-color')).toBe(true)
  click('.split-color[aria-pressed="true"]')
  expect($('.split-popover .pen-popover-delete').getAttribute('aria-disabled')).toBe('true')
  act(() => void $('.split-popover button').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))

  click('.split-width[aria-pressed="true"]')
  expect($('.split-popover input[type="range"]')).not.toBeNull()
  click('.split-popover .pen-step:not(.pen-step-down)')
  expect(state.pens[0]!.width).toBe(2.1)
  act(() => void $('.split-popover input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))

  click('.split-opacity')
  expect(document.querySelectorAll('.split-popover input, .split-popover button')).toHaveLength(1)
  act(() => void $('.split-popover input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))

  click('.pen-add')
  click('.split-kinds [data-kind="highlighter"]')
  click('.split-add')
  expect(state.pens).toHaveLength(4)
  expect(state.selected).toBe(3)
  expect(document.activeElement).toBe($('[data-slot="3"]'))
  expect($('.split-opacity').getAttribute('aria-disabled')).toBe('true')
  act(() => root.unmount())
})
