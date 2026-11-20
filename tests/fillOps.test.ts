// Story 35.10: addFill and the ops a fill takes part in (spec/fill.md).
import { describe, expect, test } from 'vitest'
import { validateNote, type Note } from '../src/model/note'
import { selectTap } from '../src/model/select'
import { EraseScan, applyOp, type Ctx } from '../src/ops/ops'

const ctx: Ctx = { rev: 'r2', now: '2026-11-20T00:00:00.000Z', editedBy: 'T', lastSeenRemoteSeq: 0, ids: ['a', 'b'] }
const fill = () => ({ id: 'f1', type: 'fill', color: '#e03131', tolerance: 16, path: [[[10, 10], [40, 10], [40, 30.123], [10, 30]]] })
const note = (): Note => ({
  formatVersion: 4, noteId: 'n', meta: { title: 't' }, metaRev: 'm', metaSeq: 1, orderRev: 'o', orderSeq: 1,
  pages: [{ id: 'p', width: 595, height: 842, background: 'plain', rev: 'r1', seq: 1, editedAt: '2026-11-19T00:00:00.000Z', editedBy: 'T', elements: [] }],
})
const els = (n: Note) => n.pages[0]!.elements as Record<string, any>[]
const ok = (r: ReturnType<typeof applyOp>) => {
  if ('error' in r) throw new Error(r.error)
  return r
}

describe('addFill', () => {
  test('rounds, one undo step removes it, redo restores it', () => {
    const r = ok(applyOp(note(), { op: 'addFill', pageId: 'p', fill: fill() }, ctx))
    expect(els(r.note)[0]!.path[0][2]).toEqual([40, 30.12])
    const u = ok(applyOp(r.note, r.inverse!, ctx))
    expect(els(u.note)).toEqual([])
    expect(els(ok(applyOp(u.note, u.inverse!, ctx)).note)[0]!.id).toBe('f1')
  })

  test('an invalid fill is refused', () => {
    expect(applyOp(note(), { op: 'addFill', pageId: 'p', fill: { ...fill(), path: [[[1, 2]]] } }, ctx)).toEqual({ error: 'invalidFill' })
  })
})

describe('a fill in other rules', () => {
  const withFill = () => ok(applyOp(note(), { op: 'addFill', pageId: 'p', fill: fill() }, ctx)).note

  test('move shifts every point; tap hits the polygon', () => {
    const moved = ok(applyOp(withFill(), { op: 'move', pageId: 'p', ids: ['f1'], dx: 5, dy: 1 }, ctx)).note
    expect(els(moved)[0]!.path[0][0]).toEqual([15, 11])
    expect(selectTap(els(moved), [30, 20])).toBe('f1')
    expect(selectTap(els(moved), [100, 100])).toBeNull()
  })

  test('both erasers remove a fill whole; outside the polygon it stays; the live scan agrees', () => {
    for (const op of ['eraseStrokes', 'erasePartial']) {
      const r = ok(applyOp(withFill(), { op, pageId: 'p', path: [[20, 20]], width: 10 }, ctx))
      expect(els(r.note)).toEqual([])
      expect(els(ok(applyOp(r.note, r.inverse!, ctx)).note)[0]!.id).toBe('f1') // undo
    }
    expect(els(ok(applyOp(withFill(), { op: 'eraseStrokes', pageId: 'p', path: [[100, 100]], width: 10 }, ctx)).note)).toHaveLength(1)
    const scan = new EraseScan(withFill().pages[0]!, 10, true)
    scan.push([20, 20])
    expect([...scan.targets().fadeIds]).toEqual(['f1'])
  })

  test('a fill in a version 3 file is unreadable, in version 4 it is kept', () => {
    const j = { ...withFill(), formatVersion: 3 }
    expect(validateNote(j).result).toBe('unreadable')
    expect(validateNote(withFill()).result).toBe('ok')
  })
})
