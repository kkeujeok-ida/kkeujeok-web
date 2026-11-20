import { describe, expect, test } from 'vitest'
import { decodeKkj, encodeKkj } from '../src/model/kkjCodec'
import { toolOpacity } from '../src/model/brush'
import { PEN_WIDTH, defaultPen, switchKind } from '../src/model/pen'
import { isStampTool, pencilStampsV2 } from '../src/render/pencilTexture'
import { strokeOutlineFor } from '../src/render/strokeOutline'

const pts = [[0, 0, 0.5, 0], [30, 0, 0.5, 30], [60, 10, 0.5, 60]]

describe('brush kinds (Story 35.3)', () => {
  test('isStampTool: pencil and the six stamp kinds, not marker, pen or unknown', () => {
    for (const t of ['pencil', 'airbrush', 'paintbrush', 'watercolor', 'crayon', 'charcoal', 'spray']) expect(isStampTool(t)).toBe(true)
    for (const t of ['marker', 'pen', 'tape', 'highlighter', 'toString', 'future', undefined]) expect(isStampTool(t)).toBe(false)
  })

  test('marker is a band: the tape outline, 0.8 default opacity', () => {
    expect(strokeOutlineFor('marker', 10, false, pts)).toEqual(strokeOutlineFor('tape', 10, false, pts))
    expect(toolOpacity('marker')).toBe(0.8)
  })

  test('an unknown tool draws as stamps of the pencil table and as a pen outline', () => {
    const o = { id: 'a', width: 4, usePressure: true, points: pts }
    expect(pencilStampsV2({ ...o, tool: 'future' })).toEqual(pencilStampsV2(o))
    expect(strokeOutlineFor('future', 4, true, pts)).toEqual(strokeOutlineFor('pen', 4, true, pts))
  })

  test('spray makes 8 stamps per position', () => {
    const o = { id: 'a', width: 24, usePressure: false, points: pts }
    expect(pencilStampsV2({ ...o, tool: 'spray' }).length % 8).toBe(0)
  })

  test('switchKind to a new kind takes its default width; ranges match the table', () => {
    expect(switchKind(defaultPen, 'spray').width).toBe(24)
    expect(PEN_WIDTH.spray).toEqual({ min: 6, max: 80 })
  })

  test('a v4 note with an unknown tool keeps tool and width through write and read', async () => {
    const stroke = { id: 's1', type: 'stroke', tool: 'future', color: '#000000', width: 99, usePressure: true, points: [[1, 2, 0.5, 0]] }
    const note = {
      formatVersion: 4, noteId: 'n', meta: { title: 't' }, metaRev: 'r', metaSeq: 1, orderRev: 'r', orderSeq: 1,
      pages: [{ id: 'p', width: 595, height: 842, background: 'plain', rev: 'r', seq: 1, editedAt: '2026-11-08T04:20:00.000Z', editedBy: 'x', elements: [stroke] }],
    }
    const r = await decodeKkj(await encodeKkj(note as never))
    expect(r.result).toBe('ok')
    expect(r.note!.pages[0]!.elements[0]).toEqual(stroke)
  })
})
