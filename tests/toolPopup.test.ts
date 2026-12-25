// @vitest-environment jsdom
// Story 83.5: the tool area "open on tap" (one button and a bubble with every tool).
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { I18nContext, createI18n } from '../src/i18n'
import { defaultPen } from '../src/model/pen'
import { createToolbarOptions, sharedToolbarOptions, toolbarOptions } from '../src/storage/toolbarOptions'
import { PenToolbar } from '../src/ui/library/PenToolbar'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

test('the store keeps a write and reads junk as the defaults', () => {
  const m = new Map<string, string>()
  const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
  createToolbarOptions(storage).write({ style: 'slots', toolArea: { slots: 'popup', split: 'popup' } })
  expect(createToolbarOptions(storage).read().toolArea.slots).toBe('popup')
  m.set('kkeujeok.toolbarOptions', 'not json')
  expect(createToolbarOptions(storage).read()).toEqual(toolbarOptions({}))
})

test('popup: pick a tool from the bubble, press it again for its settings', () => {
  const eraserEdit = vi.fn()
  const noop = () => {}
  const Harness = () => {
    const [tool, setTool] = useState<Parameters<typeof PenToolbar>[0]['tool']>('pen')
    return createElement(PenToolbar, { pens: [defaultPen], selected: 0, onSelect: noop, onEdit: noop, onAdd: noop, onMove: noop, tool, onToolChange: setTool, onShapeEdit: noop, onFillEdit: noop, onLaserEdit: noop, eraserMode: 'stroke', onEraserEdit: eraserEdit })
  }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const render = () => act(() => root.render(createElement(I18nContext.Provider, { value: createI18n({ navigatorLanguage: 'en' }) }, createElement(Harness))))
  const $ = <T extends HTMLElement = HTMLButtonElement>(s: string) => host.querySelector<T>(s)!
  const click = (s: string) => act(() => $(s).click())

  // Nothing stored: the tools stay on the bar.
  render()
  expect($('.toolbar-tools')).toBeNull()
  expect($('.pen-toolbar [data-tool="eraser"]')).not.toBeNull()

  sharedToolbarOptions().write({ style: 'slots', toolArea: { slots: 'popup', split: 'popup' } })
  act(() => root.render(null))
  render()
  expect($('.pen-toolbar [data-tool="lasso"]')).toBeNull()
  expect($('.toolbar-tools').getAttribute('aria-label')).toBe('Tools')
  expect($('.toolbar-tools').dataset.tool).toBeUndefined()

  click('.toolbar-tools')
  expect(host.querySelectorAll('.tools-list button')).toHaveLength(9)
  click('.tools-list [data-tool="eraser"]')
  expect($('.tools-list')).toBeNull()
  expect($('.toolbar-tools').dataset.tool).toBe('eraser')
  expect(document.activeElement).toBe($('.toolbar-tools'))
  expect(eraserEdit).not.toHaveBeenCalled()

  click('.toolbar-tools')
  expect(document.activeElement).toBe($('.tools-list [data-tool="eraser"]'))
  click('.tools-list [data-tool="eraser"]')
  expect(eraserEdit).toHaveBeenCalledOnce()

  // Esc closes and returns the focus to the button.
  click('.toolbar-tools')
  act(() => void $('.tools-list button').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  expect($('.tools-list')).toBeNull()
  expect(document.activeElement).toBe($('.toolbar-tools'))
  act(() => root.unmount())
})
