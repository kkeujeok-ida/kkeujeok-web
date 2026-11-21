// @vitest-environment jsdom
// Story 55.3: an export is saved by the browser first; [Share] appears only where the browser can share files.
import { act, createElement } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { ExportNotice, saveExport } from '../src/ui/exportNotice'
import { type Mounted, mountUi } from './syncUiHarness'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let m: Mounted | undefined
afterEach(() => {
  m?.unmount()
  m = undefined
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'share')
  Reflect.deleteProperty(navigator, 'canShare')
})

const stubDownload = () => {
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
  return vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
}

test('saved: the notice names the file, no Share button without Web Share', () => {
  const click = stubDownload()
  m = mountUi(createElement(ExportNotice), 'en')
  act(() => saveExport('a.pdf', new Uint8Array([1]), 'application/pdf'))
  expect(click).toHaveBeenCalledOnce() // the browser download
  expect(m.q('.export-notice')!.textContent).toContain('Saved: a.pdf')
  expect(m.q('.export-notice button')).toBeNull()
})

test('with Web Share for files the Share button calls navigator.share and only then', () => {
  stubDownload()
  const share = vi.fn(() => Promise.resolve())
  Object.assign(navigator, { share, canShare: () => true })
  m = mountUi(createElement(ExportNotice), 'en')
  act(() => saveExport('a.png', new Uint8Array([1]), 'image/png'))
  expect(share).not.toHaveBeenCalled() // never by itself
  act(() => void m!.q('.export-notice button')!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  expect(share).toHaveBeenCalledOnce()
})

test('a download that cannot start says so', () => {
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
    throw new Error('blocked')
  })
  URL.createObjectURL = vi.fn(() => 'blob:x')
  m = mountUi(createElement(ExportNotice), 'en')
  act(() => saveExport('a.pdf', new Uint8Array([1]), 'application/pdf'))
  expect(m.q('.export-notice')!.textContent).toContain('Could not save.')
})
