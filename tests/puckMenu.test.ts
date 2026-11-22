// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { defaultPen } from '../src/model/pen'
import { sizeText, stepValue } from '../src/model/puck'
import { DrawingPuck } from '../src/ui/library/DrawingPuck'
import type { PuckApi } from '../src/ui/library/PuckMenu'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLElement
let root: Root
let size = 2
const applied: string[] = []
const api: PuckApi = {
  current: 'brush',
  enabled: (id) => id !== 'redo',
  apply: (id) => (applied.push(id), id === 'color'),
  get: (k) => (k === 'size' ? { value: size, lo: 0.5, hi: 10, step: 0.1 } : { value: 80, lo: 0, hi: 100, step: 1 }),
  set: (k, v) => void (k === 'size' && (size = v)),
}
const key = (el: Element, k: string) => act(() => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })))

beforeEach(() => {
  localStorage.clear()
  applied.length = 0
  size = 2
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root.render(createElement(DrawingPuck, { tool: 'pen', pen: defaultPen, size, opacity: 1, api })))
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

describe('puck menu (Story 38.5)', () => {
  test('Enter opens the menu on the current tool; arrows move; Enter applies; Esc closes and the puck gets focus back', () => {
    const puck = host.querySelector<HTMLButtonElement>('.drawing-puck')!
    puck.focus()
    key(puck, 'Enter')
    const menu = document.querySelector('[role="menu"]')!
    expect(menu.querySelectorAll('[role="menuitemradio"], [role="menuitem"]')).toHaveLength(11)
    expect(puck.getAttribute('aria-expanded')).toBe('true')
    expect((document.activeElement as HTMLElement).dataset.id).toBe('brush')
    key(document.activeElement!, 'ArrowRight')
    expect((document.activeElement as HTMLElement).dataset.id).toBe('eraser')
    key(document.activeElement!, 'Enter')
    expect(applied).toEqual(['eraser'])
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(puck)
    key(puck, 'Enter')
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(puck)
  })

  test('size: Enter makes a spinbutton, arrows step it, Esc restores the value, a second Esc closes', () => {
    const puck = host.querySelector<HTMLButtonElement>('.drawing-puck')!
    key(puck, 'Enter')
    const item = (id: string) => document.querySelector<HTMLElement>(`[data-id="${id}"]`)!
    item('size').focus()
    key(item('size'), 'Enter')
    expect(item('size').getAttribute('role')).toBe('spinbutton')
    key(item('size'), 'ArrowUp')
    expect(size).toBeGreaterThan(2)
    expect(item('size').getAttribute('aria-valuetext')).toBe(sizeText(size))
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
    expect(size).toBe(2)
    expect(item('size').getAttribute('role')).toBe('menuitem')
    expect(document.querySelector('[role="menu"]')).not.toBeNull()
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
    expect(document.querySelector('[role="menu"]')).toBeNull()
  })

  test('a disabled item is reachable but does nothing; step helper and size text', () => {
    key(host.querySelector('.drawing-puck')!, 'Enter')
    const redo = document.querySelector<HTMLElement>('[data-id="redo"]')!
    expect(redo.getAttribute('aria-disabled')).toBe('true')
    key(redo, 'Enter')
    expect(applied).toEqual([])
    expect(stepValue('size', 2, 1, 0.5, 10, 0.1)).toBe(2.2)
    expect(stepValue('size', 0.5, -1, 0.5, 10, 0.1)).toBe(0.5)
    expect(stepValue('opacity', 98, 1, 0, 100, 1)).toBe(100)
    expect([sizeText(2), sizeText(12), sizeText(12.5), sizeText(96)]).toEqual(['2.0', '12', '12.5', '96'])
  })
})
