import { expect, test } from 'vitest'
import { toItem } from '../src/ui/library/useLibrary'
import { canvasModeOf, canvasThumbBox } from '../src/model/canvasRules'
import { validateNote } from '../src/model/note'
import { createCanvas, createNote } from '../src/ops/ops'

const ids = { noteId: 'n', pageId: 'p', pageRev: 'r', metaRev: 'm', orderRev: 'o', now: '2026-01-01T00:00:00.000Z', editedBy: 'x' }

test('a created canvas reads, is a canvas and gets the library badge; a plain note does not', () => {
  const r = createCanvas({ title: 'c', existingTitles: [], width: 100, height: 64, background: { type: 'color', value: '#ffffff' }, ...ids })
  if (!('note' in r)) throw new Error(r.error)
  const read = validateNote(JSON.parse(JSON.stringify(r.note)))
  expect(read.result).toBe('ok')
  expect(canvasModeOf(r.note.meta.kind, r.note.pages)).toBe('canvas')
  expect(toItem({ noteId: 'n', result: read } as never).canvas).toBe(true)
  const n = createNote({ title: 'n', existingTitles: [], background: 'plain', orientation: 'portrait', ...ids })
  if (!('note' in n)) throw new Error(n.error)
  expect(toItem({ noteId: 'n', result: { result: 'ok', writable: true, note: n.note } } as never).canvas).toBeUndefined()
})

test('a canvas thumbnail keeps its own ratio inside the 3:4 card (Story 50.3)', () => {
  const ratio = (w: number, h: number) => { const b = canvasThumbBox(w, h); return (b.width * 3) / (b.height * 4) }
  for (const [w, h] of [[1080, 1080], [1920, 1080], [595, 842], [300, 2000]] as const) {
    const b = canvasThumbBox(w, h)
    expect(Math.max(b.width, b.height)).toBe(100)
    expect(ratio(w, h)).toBeCloseTo(w / h, 6)
  }
  expect(canvasThumbBox(1080, 1080)).not.toEqual(canvasThumbBox(1920, 1080))
})
