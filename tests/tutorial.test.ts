// @vitest-environment jsdom
// First-use tutorial (epic 84): first entry, keyboard, missing targets, blocked storage, show again.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { I18nContext, createI18n } from '../src/i18n'
import { TOURS, resetTours, tourSeen } from '../src/storage/hints'
import { Tutorial, holeAround } from '../src/ui/Tutorial'

vi.unmock('../src/ui/Tutorial')
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const i18n = createI18n({ navigatorLanguage: 'ko-KR', storage: { getItem: () => null, setItem: () => {} }, applyLang: () => {} })
let host: HTMLElement
let root: Root
beforeEach(() => {
  // jsdom has no modal dialogs and no layout.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 40, 40))
  const m = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const targets = (...names: string[]) =>
  names.map((n) => {
    const b = document.createElement('button')
    b.dataset.tour = n
    document.body.append(b)
    return b
  })
const mount = (screen: (typeof TOURS)[number]) => {
  act(() => root.render(null))
  act(() => root.render(createElement(I18nContext.Provider, { value: i18n }, createElement(Tutorial, { screen }))))
}
const dialog = () => host.querySelector('dialog')
const text = () => dialog()!.querySelector('p')!.textContent
const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent!.startsWith(label))!
const click = (label: string) => act(() => button(label).click())
const key = (k: string) => act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })))

test('each screen opens once, and again after "show again"', () => {
  targets('new-note', 'search', 'tools', 'market-upload')
  for (const screen of TOURS) {
    mount(screen)
    expect(dialog()?.open).toBe(true)
    click('건너뛰기')
    expect(dialog()).toBeNull()
    mount(screen)
    expect(dialog()).toBeNull()
  }
  resetTours()
  for (const screen of TOURS) {
    mount(screen)
    expect(dialog()).not.toBeNull()
  }
})

test('keyboard: Next advances, Esc skips, focus returns, keys do not reach the screen', () => {
  const [opener] = targets('new-note', 'search')
  opener!.focus()
  const heard = vi.fn()
  document.addEventListener('keydown', heard)
  mount('library')
  expect(document.activeElement).toBe(button('다음'))
  // Folders falls back to the new-note button; the market entry is absent, so three steps.
  expect(text()).toBe('1/3, 여기서 새 노트를 만들어요')
  key('/')
  click('다음') // Enter on a focused button is a click
  expect(text()).toBe('2/3, 폴더로 노트를 정리해요')
  key('Escape')
  expect(dialog()).toBeNull()
  expect(document.activeElement).toBe(opener)
  expect(tourSeen('library')).toBe(true)
  expect(heard).not.toHaveBeenCalled()
  document.removeEventListener('keydown', heard)
})

test('the last step is Done; no target or another dialog keeps it closed', async () => {
  mount('editor')
  expect(dialog()).toBeNull()
  const other = document.createElement('div')
  other.setAttribute('role', 'dialog')
  document.body.append(other)
  targets('more')
  mount('editor')
  expect(dialog()).toBeNull()
  await act(async () => other.remove()) // the open one is noticed without a remount
  click('완료')
  expect(tourSeen('editor')).toBe(true)
})

test('a dialog that appears later takes over; the screen stays unseen', async () => {
  targets('more')
  mount('editor')
  const other = document.createElement('div')
  other.setAttribute('role', 'alertdialog')
  const ok = other.appendChild(document.createElement('button'))
  await act(async () => void document.body.append(other))
  expect(dialog()).toBeNull()
  expect(document.activeElement).toBe(ok)
  expect(tourSeen('editor')).toBe(false)
  await act(async () => other.remove())
  expect(dialog()?.open).toBe(true)
})

test('nothing behind scrolls while open', () => {
  targets('more')
  mount('editor')
  for (const type of ['wheel', 'touchmove']) {
    const e = new Event(type, { bubbles: true, cancelable: true })
    dialog()!.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(true)
  }
})

test('blocked storage: it opens and closes without an error', () => {
  const blocked = () => {
    throw new Error('blocked')
  }
  vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked })
  targets('market-card')
  mount('market')
  click('완료')
  expect(dialog()).toBeNull()
  expect(() => resetTours()).not.toThrow()
})

test('the pill shows the step count; a button gets a circle, a bar holds all of itself', () => {
  targets('new-note', 'search')
  mount('library')
  expect(button('다음').textContent).toBe('다음1/3')
  expect(holeAround([10, 10, 48, 48])).toEqual([6, 6, 56, 56])
  const [l, , w] = holeAround([100, 100, 400, 48])
  expect(l).toBeLessThan(96)
  expect(l + w).toBeGreaterThan(504)
})

test('the corner label steps down when the target is in the corner', () => {
  targets('more') // the mocked target sits at 10,10
  mount('editor')
  expect(host.querySelector('.tour-label')!.textContent).toBe('튜토리얼')
  expect(host.querySelector('.tour-label')!.classList.contains('is-low')).toBe(true)
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue(new DOMRect(500, 300, 40, 40))
  mount('editor')
  expect(host.querySelector('.tour-label')!.classList.contains('is-low')).toBe(false)
})
