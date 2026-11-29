// Spec market.md "New note from a diary": all pages as a PDF import makes them, the record name as the title, and the
// marked page as the note's user cover.
import { newId } from '../model/ids'
import { createNote } from '../ops/ops'
import type { LibraryRecord } from '../model/marketRecord'
import type { Note } from '../model/note'
import { USER_COVER_PREFIX } from '../model/customRules'
import { browserPdfjs, probePdf, type PdfJs } from '../model/pdfParse'
import { pdfImport } from '../model/pdfRules'
import { coverJpeg, diaryCoverSize, openPdf, renderPdfPage } from '../render/pdfThumb'
import type { AssetStore } from '../storage/assetStore'
import { sha256Hex } from '../util/sha256'

/** The page as a JPEG cover; null when no image can be made. */
export async function renderCover(bytes: Uint8Array, page: number, load: () => Promise<PdfJs>): Promise<Uint8Array | null> {
  try {
    const doc = await openPdf(bytes, load)
    try {
      const canvas = await renderPdfPage(doc, page, diaryCoverSize)
      return canvas && (await coverJpeg(canvas))
    } finally {
      void doc.loadingTask.destroy()
    }
  } catch {
    return null
  }
}

export type DiaryNoteDeps = {
  /** The PDF bytes, from this browser or Drive; null when neither has them. */
  asset: (hash: string) => Promise<Uint8Array | null>
  assets: Pick<AssetStore, 'put'>
  write: (note: Note) => Promise<unknown>
  editedBy: string
  load?: () => Promise<PdfJs>
  cover?: typeof renderCover
}

/** The new note's id; `noFile` without the PDF bytes. Rejects when this browser cannot be written. */
export async function noteFromDiary(record: LibraryRecord, d: DiaryNoteDeps): Promise<{ noteId: string } | { error: 'noFile' }> {
  const hash = record.assets[0]!
  const bytes = await d.asset(hash).catch(() => null)
  if (!bytes) return { error: 'noFile' }
  const load = d.load ?? browserPdfjs
  const p = await probePdf(new Blob([bytes as BlobPart]), load, new AbortController().signal, () => {})
  const imp = pdfImport({ fileName: '', size: p.size, head: p.head, sha256: hash, parse: p.parse })
  if ('error' in imp) return { error: 'noFile' }

  let coverId: string | undefined
  const jpeg = record.cover == null ? null : await (d.cover ?? renderCover)(bytes, record.cover, load)
  if (jpeg) {
    const h = await sha256Hex(jpeg)
    await d.assets.put(h, 'jpg', jpeg) // the note upload sends it before the note
    coverId = USER_COVER_PREFIX + h
  }

  const noteId = newId()
  const now = new Date().toISOString()
  const r = createNote({ title: record.name, existingTitles: [], background: 'plain', orientation: 'portrait', noteId, pageId: newId(), pageRev: newId(), metaRev: newId(), orderRev: newId(), now, editedBy: d.editedBy, ...(coverId && { coverId }) })
  if ('error' in r) throw new Error(r.error)
  r.note.meta.title = record.name // as it is
  r.note.pages = imp.pages.map((q) => ({ id: newId(), width: q.width, height: q.height, background: q.background, rev: newId(), seq: 1, editedAt: now, editedBy: d.editedBy, elements: [] }))
  await d.write(r.note)
  return { noteId }
}
