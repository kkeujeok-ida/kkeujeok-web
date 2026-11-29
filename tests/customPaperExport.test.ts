// spec/export.md: a custom page on black paper.
import { PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib'
import { deflateSync } from 'node:zlib'
import { describe, expect, test } from 'vitest'
import { buildPdf } from '../src/export/pdfExport'

/** A `w` x 1 opaque gray PNG (CRCs are not checked by pdf-lib). */
function png(w: number): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    return Buffer.concat([len, Buffer.from(type), data, Buffer.alloc(4)])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(1, 4)
  head[8] = 8
  return new Uint8Array(Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.alloc(w + 1))), chunk('IEND', Buffer.alloc(0))]))
}

describe('custom paper PDF export', () => {
  test('black: paper fill, then the inverted picture', async () => {
    const hash = 'a'.repeat(64)
    const r = await buildPdf({
      note: { meta: { title: 't' }, pages: [{ id: 'p', width: 100, height: 100, background: { type: 'custom', asset: hash }, paper: 'black', elements: [] }] } as never,
      range: { mode: 'all', current: 1 },
      fonts: async () => {
        throw new Error('no text')
      },
      assets: { get: async () => ({ ext: 'png', bytes: png(2) }) },
      invertPaper: async () => png(3), // 3 px wide: tells the inverted one from the original
    })
    if (!r.ok) throw new Error(r.error)
    const out = await PDFDocument.load(new Uint8Array(await r.blob.arrayBuffer()))
    const xobjects = out.getPage(0).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict)
    const drawn = xobjects.values().map((ref) => (out.context.lookup(ref) as PDFRawStream).dict.get(PDFName.of('Width'))!.toString())
    expect(drawn).toEqual(['3'])
    const content = [...out.context.enumerateIndirectObjects()]
      .filter(([, o]) => o instanceof PDFRawStream)
      .map(([, o]) => Buffer.from(decodePDFRawStream(o as PDFRawStream).decode()).toString('latin1'))
      .find((t) => t.includes(' Do'))!
    const fill = content.search(/0\.0862\d* 0\.090\d* 0\.101\d* rg/) // #16171a
    expect(fill).toBeGreaterThan(-1)
    expect(fill).toBeLessThan(content.indexOf(' Do'))
  })
})
