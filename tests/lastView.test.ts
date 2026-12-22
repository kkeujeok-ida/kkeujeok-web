// @vitest-environment jsdom
// Story 80.2, the last place on the writer itself (spec page-view "Last place"): other page views, and a merge after opening.
import { afterEach, beforeEach, expect, test } from 'vitest'
import type { Note } from '../src/model/note'
import { defaultPen } from '../src/model/pen'
import { History } from '../src/ops/history'
import type { PageViewMode } from '../src/storage/viewMode'
import { Writer } from '../src/ui/library/writer'
import { PA, PB, mkNote } from './uploadHarness'

const PC = '01926f3a-0000-7000-8000-0000000000b3'
const proto = HTMLCanvasElement.prototype
const origRect = proto.getBoundingClientRect
const origCtx = proto.getContext
beforeEach(() => {
  proto.getBoundingClientRect = () => ({ width: 595, height: 400, left: 0, top: 0, right: 595, bottom: 400, x: 0, y: 0, toJSON() {} }) as DOMRect
  proto.getContext = (() => new Proxy({}, { get: () => () => undefined, set: () => true })) as never
})
afterEach(() => {
  proto.getBoundingClientRect = origRect
  proto.getContext = origCtx
})

const three = () => mkNote({ title: 't', pages: { [PA]: 'a1', [PB]: 'b1', [PC]: 'c1' } })
/** As the editor does it: attach first, then the stored page view. */
function open(note: Note, mode?: PageViewMode) {
  const w = new Writer(new History(note), { writeNote: async () => {}, close: () => {} } as never, () => defaultPen, () => {}, () => 'X')
  w.resumeAt = { pageId: PC, x: 297.5, y: 400 }
  w.attach(document.createElement('canvas'))
  if (mode) w.setViewMode(mode)
  return w
}

test.each<PageViewMode>([
  { pagination: 'scroll', direction: 'vertical', pages: 1 },
  { pagination: 'scroll', direction: 'vertical', pages: 2 },
  { pagination: 'turn', direction: 'vertical', pages: 1 },
])('the point of the page comes back: %o', (mode) => {
  const p = open(three(), mode).place()!
  expect(p.pageId).toBe(PC)
  expect(p.y).toBeCloseTo(400, 5)
})

test.each<PageViewMode>([
  { pagination: 'scroll', direction: 'horizontal', pages: 1 },
  { pagination: 'turn', direction: 'horizontal', pages: 2 },
])('sideways: the page comes back: %o', (mode) => {
  expect(open(three(), mode).place()!.pageId).toBe(PC)
})

test('a merge that only reorders the pages keeps the page until the view is moved', () => {
  const base = three()
  const w = open(base)
  const [a, b, c] = base.pages as [Note['pages'][0], Note['pages'][0], Note['pages'][0]]
  const remote = { ...base, pages: [a, c, b], orderSeq: base.orderSeq + 5, orderRev: 'o9' } as Note
  const r = w.applyMerge({ base, localAtStart: base, remote, ctx: { rev: 'r', now: '2026-12-22T00:00:00.000Z', editedBy: 'x', lastSeenRemoteSeq: 0 } as never })
  expect(r.result).toBe('merged')
  expect(w.history.note.pages.map((p) => p.id)).toEqual([PA, PC, PB])
  expect(w.place()).toMatchObject({ pageId: PC })
  expect(w.place()!.y).toBeCloseTo(400, 5)
})
