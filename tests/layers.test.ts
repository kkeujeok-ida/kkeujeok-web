// Layers beyond the shared fixtures (Epic 37): the note-level ops, one undo step, the hidden-layer rule, the plain-page shortcut.
import { describe, expect, test } from 'vitest'
import { History } from '../src/ops/history'
import { type Ctx, applyOp, erasePieces } from '../src/ops/ops'
import { isPlainLayers } from '../src/model/layers'
import type { Note } from '../src/model/note'

const stroke = (id: string, layerId?: string, x = 10) => ({ id, type: 'stroke', tool: 'pen', color: '#000000', width: 3, usePressure: false, points: [[x, 20, 0.5, 0], [x + 20, 20, 0.5, 16]], ...(layerId && { layerId }) })
const note = (elements: unknown[], layers?: unknown[]): Note =>
  ({ formatVersion: 4, noteId: 'n', meta: { title: 't' }, metaRev: 'm', metaSeq: 1, orderRev: 'o', orderSeq: 1,
    pages: [{ id: 'p', width: 595, height: 842, background: 'plain', rev: 'r', seq: 1, editedAt: 'x', editedBy: 'y', elements, ...(layers && { layers }) }] }) as Note
const ctx = (n: number): Ctx => ({ rev: `r${n}`, now: 'x', editedBy: 'y', lastSeenRemoteSeq: 0 })
const L = (id: string, extra = {}) => ({ id, name: id, visible: true, opacity: 1, blend: 'normal', ...extra })

describe('layer ops on a note', () => {
  test('mergeDown warns, is one undo step, and undo restores layers and elements', () => {
    const n = note([stroke('a', 'low'), stroke('b', 'up')], [L('low'), L('up', { opacity: 0.5 })])
    const r = applyOp(n, { op: 'mergeDown', pageId: 'p', id: 'up' }, ctx(1))
    expect('note' in r && r.warning).toBe('visualChange')
    const h = new History(n)
    expect(h.doOp({ op: 'mergeDown', pageId: 'p', id: 'up' }, ctx(1))).toBeNull()
    expect(h.note.pages[0]!.layers).toHaveLength(1)
    expect(h.undo(ctx(2))).toBeNull()
    expect(h.note.pages[0]!.layers).toEqual([L('low'), L('up', { opacity: 0.5 })])
    expect(h.note.pages[0]!.elements.map((e) => (e as { layerId: string }).layerId)).toEqual(['low', 'up'])
  })
  test('an unknown page and a failed op change nothing', () => {
    const n = note([stroke('a')])
    expect(applyOp(n, { op: 'addLayer', pageId: 'zz', id: 'x' }, ctx(1))).toEqual({ error: 'pageNotFound' })
    expect(applyOp(n, { op: 'deleteLayer', pageId: 'p', id: 'base' }, ctx(1))).toEqual({ error: 'lastLayer' })
  })
  test('a new text box goes on the layer the op names', () => {
    const n = note([], [L('a'), L('b')])
    const r = applyOp(n, { op: 'createTextBox', pageId: 'p', layerId: 'a', x: 0, y: 0, width: 100, text: 'hi', runs: [] }, { ...ctx(1), ids: ['t1'] })
    expect('note' in r && (r.note.pages[0]!.elements[0] as { layerId: string }).layerId).toBe('a')
  })
})

describe('hidden layers and plain pages', () => {
  test('the eraser does not hit an element on a hidden layer', () => {
    const page = note([stroke('a', 'low'), stroke('b', 'up')], [L('low'), L('up', { visible: false })]).pages[0]!
    expect(erasePieces(page, [[15, 20]], 4).map((h) => h.index)).toEqual([0])
  })
  test('a page with one plain layer (or none) is drawn as before', () => {
    expect(isPlainLayers({})).toBe(true)
    expect(isPlainLayers({ layers: [L('x')] })).toBe(true)
    expect(isPlainLayers({ layers: [L('x', { opacity: 0.5 })] })).toBe(false)
    expect(isPlainLayers({ layers: [L('x'), L('y')] })).toBe(false)
  })
})

test('mergeDown returns the layer it leaves, which becomes the active one (Story 54.1)', async () => {
  const { applyLayerOp } = await import('../src/model/layers')
  const page = note([stroke('a', 'low'), stroke('b', 'up')], [L('low'), L('up')]).pages[0]!
  const r = applyLayerOp(page as never, { op: 'mergeDown', id: 'up' }, ctx(1))
  expect('activeLayerId' in r && r.activeLayerId).toBe('low')
})
