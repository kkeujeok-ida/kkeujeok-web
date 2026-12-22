// @vitest-environment jsdom
// Story 48.4: the gesture rows in settings pick, move on conflict, persist and reset.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { I18nContext, createI18n } from '../src/i18n'
import { gesturesResolve } from '../src/model/gestures'
import { GESTURES_KEY, getGestures, readGestures, readOneFingerScroll, setGestures } from '../src/storage/gestures'
import { Settings } from '../src/ui/Settings'
import { signedIn } from './helpers'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLElement
let root: Root | undefined
beforeEach(() => {
  localStorage.clear()
  setGestures(gesturesResolve(null))
  host = document.createElement('div')
  document.body.append(host)
  Element.prototype.scrollIntoView = vi.fn()
  const i18n = createI18n({ storage: { getItem: () => 'en', setItem: () => {} }, navigatorLanguage: 'en' })
  root = createRoot(host)
  act(() => root!.render(createElement(I18nContext.Provider, { value: i18n }, createElement(Settings, { auth: signedIn, onClose: () => {} }))))
})
afterEach(() => {
  act(() => root!.unmount())
  host.remove()
})

const row = (g: string) => [...host.querySelectorAll<HTMLSelectElement>('.settings-section select')].find((s) => s.getAttribute('aria-label')!.startsWith(g))!
const pick = (g: string, v: string) => act(() => {
  const s = row(g)
  s.value = v
  s.dispatchEvent(new Event('change', { bubbles: true }))
})

describe('gesture settings', () => {
  test('six labelled rows with the default actions; only allowed actions are offered', () => {
    expect(host.querySelectorAll('.settings-section select')).toHaveLength(6)
    expect(row('Two-finger pinch').getAttribute('aria-label')).toBe('Two-finger pinch, current action: Zoom')
    expect([...row('Two-finger pinch').options].map((o) => o.value)).toEqual(['zoom', 'none'])
    expect([...row('Three fingers, up or down').options].map((o) => o.value)).toEqual(['brushSize', 'opacity', 'none'])
  })

  test('moving an action onto a used gesture clears the old one, says so, and persists the whole object', () => {
    pick('Four fingers, up or down', 'brushSize')
    expect(getGestures()).toMatchObject({ fourVertical: 'brushSize', threeVertical: 'none' })
    expect(host.querySelector('[role=status].settings-note')!.textContent).toBe('Moved Change brush size from Three fingers, up or down')
    expect(Object.keys(JSON.parse(localStorage.getItem(GESTURES_KEY)!)).sort()).toEqual(Object.keys(gesturesResolve(null)).sort())
    expect(readGestures()).toEqual(getGestures())
  })

  test('the one-finger switch is on and disabled until a pen was seen', () => {
    const input = host.querySelector<HTMLInputElement>('.gesture-switch input')!
    expect([input.checked, input.disabled]).toEqual([true, true])
    expect(readOneFingerScroll({ getItem: () => 'false', setItem: () => {} })).toBe(false)
    expect(readOneFingerScroll({ getItem: () => 'junk', setItem: () => {} })).toBe(true)
  })

  test('reset restores the defaults; junk storage reads as the defaults', () => {
    pick('Two-finger pinch', 'none')
    const reset = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Reset to defaults')!
    act(() => void reset.click())
    expect(getGestures()).toEqual(gesturesResolve(null))
    expect(readGestures({ getItem: () => '{not json', setItem: () => {} })).toEqual(gesturesResolve(null))
    expect(readGestures({ getItem: () => '"x"', setItem: () => {} })).toEqual(gesturesResolve(null))
  })
})
