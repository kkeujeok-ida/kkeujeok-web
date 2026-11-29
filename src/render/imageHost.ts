// The images of the notes on screen: the bytes (IndexedDB), their sync state with Drive, the decoded pictures the
// painter draws, and the import of a new file. One per page session; the writers and the uploader share it.
import { type ImageIo, type ImportError, type Prepared, browserImageIo, prepareImage } from '../model/imageImport'
import type { Note } from '../model/note'
import { isPdfBackground } from '../model/pdfRules'
import { isCustomBackground } from '../model/note'
import { userAssets, type UserKind } from '../storage/userAssets'
import { brushReferenced } from '../model/brushAdvanced'
import { brushAssets } from './brushAssets'
import { type BrushImportError, importBrushImage } from './brushAssetImport'
import { type BrushFile, type BrushFileError, exportBrushFile, importBrushFile } from './brushFile'
import type { CustomError } from '../model/customRules'
import type { AssetStore } from '../storage/assetStore'
import type { AssetSync } from '../sync/assetSync'
import type { ImageSource } from './imagePainter'
import { createPdfPages } from './pdfPages'
import { setCustomPaperHost } from './customPaper'
import type { PdfJs } from '../model/pdfParse'

/** The longest side a picture is kept at for drawing (pixels). */
export const DECODE_MAX = 2048
const MIME: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf' }

export type ImageHost = ImageSource & {
  /** Starts reading, fetching and confirming the assets of the images of `note` (a no-op for a note already seen). */
  watch(note: Note): void
  subscribe(fn: () => void): () => void
  /** [다시 시도] on a placeholder. */
  retry(asset: string): void
  /** A library thumbnail of a PDF page: marks the PDF on this device when its bytes are already stored. Never fetches. */
  thumbPdf(hash: string): void
  /** The file as bytes in the store and the sync state, ready for `insertImage`; nothing is stored on an error. */
  prepare(file: Blob): Promise<(Prepared & { stored: true }) | { error: ImportError | 'storeFailed' }>
  markConfirmed(hash: string): void
  /** Fetches the assets this browser lacks (received items); their ext is not known, so the bytes decide. */
  want(hashes: readonly string[]): void
  /** A tip or texture image picked from a file: checked, converted to the ink mask and stored (spec brush-advanced.md). */
  addBrushImage(file: Blob): Promise<{ hash: string } | { error: BrushImportError }>
  /** A brush as a `.kkjbrush` file (spec brush-advanced.md `brush.advanced.package`); an import stores the assets and marks them for upload. */
  exportBrush(o: { name: string; tool: string; brush: unknown }): Promise<{ bytes: Uint8Array; fileName: string } | BrushFileError>
  importBrush(file: Blob): Promise<BrushFile | BrushFileError>
  /** A user cover or paper picked from a file: checked with `custom.accept`, stored on this device, listed. */
  addUser(kind: UserKind, file: Blob): Promise<{ hash: string } | { error: CustomError | 'storeFailed' }>
  /** An object URL of a user image for a picture element; null while it is read or fetched (listeners are told). */
  userUrl(hash: string): string | null
  /** Story 9.3: keeps the bytes of an imported PDF and marks them on this device; throws when they cannot be kept. */
  storePdf(hash: string, bytes: Uint8Array): Promise<void>
  /** Drops the bytes of a PDF whose import did not finish. */
  discardPdf(hash: string): Promise<void>
}

export function createImageHost(d: { store: AssetStore; sync: AssetSync; io?: ImageIo; decodeBitmap?: (blob: Blob) => Promise<ImageBitmap>; pdfjs?: () => Promise<PdfJs> }): ImageHost {
  const io = d.io ?? browserImageIo
  const bitmaps = new Map<string, CanvasImageSource | 'broken'>()
  const decoding = new Set<string>()
  const exts = new Map<string, string>()
  const listeners = new Set<() => void>()
  const tell = () => listeners.forEach((f) => f())
  const urls = new Map<string, string>()
  const wanting = new Set<string>()
  async function loadUrl(hash: string) {
    const rec = await d.store.get(hash)
    if (!rec) return false
    urls.set(hash, URL.createObjectURL(new Blob([rec.bytes as BlobPart], { type: MIME[rec.ext] ?? '' })))
    wanting.delete(hash)
    tell()
    return true
  }
  // The tip and texture images of brushes are read from the same store; one that arrives is looked for again.
  brushAssets.use(async (h) => (await d.store.get(h))?.bytes ?? null, () => tell())
  d.sync.subscribe(() => {
    brushAssets.refresh()
    // A user image that was being fetched is here now.
    for (const h of wanting) if (!urls.has(h) && d.sync.state(h) === 'ready') void loadUrl(h)
    tell()
  })
  const pdfPages = createPdfPages({ store: d.store, sync: d.sync, changed: tell, ...(d.pdfjs && { load: d.pdfjs }) })
  let seen: Note | null = null
  const thumbChecked = new Set<string>()

  // Decodes once per hash; a hash that failed is not tried again (no endless repaint).
  async function decode(hash: string) {
    decoding.add(hash)
    try {
      const rec = await d.store.get(hash)
      if (!rec) {
        // The bytes are gone or failed their check: no retry here; the sync state forgets them (a fetch may bring them back).
        bitmaps.set(hash, 'broken')
        d.sync.dropLocal(hash)
        return
      }
      const blob = new Blob([rec.bytes as BlobPart], { type: MIME[rec.ext] ?? '' })
      let bmp = await (d.decodeBitmap ?? createImageBitmap)(blob)
      const long = Math.max(bmp.width, bmp.height)
      if (long > DECODE_MAX) {
        const k = DECODE_MAX / long
        const small = await createImageBitmap(bmp, { resizeWidth: Math.max(1, Math.round(bmp.width * k)), resizeHeight: Math.max(1, Math.round(bmp.height * k)), resizeQuality: 'high' })
        bmp.close()
        bmp = small
      }
      bitmaps.set(hash, bmp)
    } catch {
      bitmaps.set(hash, 'broken')
    } finally {
      decoding.delete(hash)
      tell()
    }
  }

  const host: ImageHost = {
    labels: { downloading: '', failed: '', broken: '' },
    pdf: pdfPages.layer,
    state: (asset) => d.sync.state(asset),
    pending: (asset) => d.sync.pending(asset),
    bitmap(hash) {
      const b = bitmaps.get(hash)
      if (b) return b
      if (!decoding.has(hash)) void decode(hash)
      return null
    },
    watch(note) {
      if (note === seen) return
      seen = note
      const found = new Map<string, string>()
      for (const p of note.pages) for (const e of p.elements as { type?: unknown; asset?: unknown; ext?: unknown }[]) if (e?.type === 'image' && typeof e.asset === 'string') found.set(e.asset, String(e.ext))
      // Brush images (stored PNG) are fetched like images; a stroke is drawn with the kind's own look until they are here.
      for (const h of brushReferenced(note)) found.set(h, 'png')
      // A custom page background is fetched like an image; its ext is not known (named by hash), so the bytes decide.
      for (const p of note.pages) if (isCustomBackground(p.background)) found.set((p.background as { asset: string }).asset, '')
      for (const [h, ext] of found) exts.set(h, ext)
      // A PDF background is fetched like an image: the page shows a placeholder until its bytes are here (Story 9.5 draws it).
      for (const p of note.pages) if (isPdfBackground(p.background)) (found.set(p.background.asset, 'pdf'), exts.set(p.background.asset, 'pdf'))
      if (found.size > 0) void d.sync.ensure(found)
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    retry(asset) {
      pdfPages.layer.retry(asset)
      d.sync.retry(asset, exts.get(asset) ?? 'jpg')
    },
    thumbPdf(hash) {
      if (thumbChecked.has(hash)) return
      thumbChecked.add(hash)
      void d.store.get(hash).then((r) => r && d.sync.markLocal(hash))
    },
    markConfirmed: (hash) => d.sync.markConfirmed(hash),
    want(hashes) {
      // Each read tries a failed one again; `ensure` skips the ones now being fetched.
      for (const h of hashes) if (d.sync.state(h) === 'failed') d.sync.retry(h, '')
      void d.sync.ensure(new Map(hashes.map((h) => [h, ''])))
    },
    async addBrushImage(file) {
      try {
        const r = await importBrushImage(file, d.store)
        if ('hash' in r) {
          exts.set(r.hash, 'png')
          d.sync.markLocal(r.hash)
          brushAssets.refresh()
        }
        return r
      } catch {
        return { error: 'storeFailed' }
      }
    },
    exportBrush: (o) => exportBrushFile(o, d.store).catch(() => ({ error: 'storeFailed' })),
    async importBrush(file) {
      try {
        const r = await importBrushFile(file, d.store)
        if ('assets' in r) {
          for (const h of r.assets) (exts.set(h, 'png'), d.sync.markLocal(h))
          brushAssets.refresh()
        }
        return r
      } catch {
        return { error: 'storeFailed' }
      }
    },
    async addUser(kind, file) {
      try {
        const r = await userAssets.add(kind, file, d.store)
        if ('error' in r) return r
        d.sync.markLocal(r.asset.hash)
        return { hash: r.asset.hash }
      } catch {
        return { error: 'storeFailed' }
      }
    },
    userUrl(hash) {
      const u = urls.get(hash)
      if (u) return u
      if (!wanting.has(hash)) {
        wanting.add(hash)
        void loadUrl(hash).then(async (ok) => {
          if (!ok) await d.sync.ensure(new Map([[hash, '']]))
        })
      }
      return null
    },
    async discardPdf(hash) {
      await d.store.remove(hash)
      d.sync.dropLocal(hash)
    },
    async storePdf(hash, bytes) {
      await d.store.put(hash, 'pdf', bytes)
      exts.set(hash, 'pdf')
      d.sync.markLocal(hash)
    },
    async prepare(file) {
      const p = await prepareImage(file, io)
      if ('error' in p) return p
      try {
        await d.store.put(p.hash, p.ext, p.bytes)
      } catch {
        p.bitmap?.close()
        return { error: 'storeFailed' }
      }
      if (p.bitmap && !bitmaps.has(p.hash) && Math.max(p.pxWidth, p.pxHeight) <= DECODE_MAX) bitmaps.set(p.hash, p.bitmap)
      else p.bitmap?.close()
      exts.set(p.hash, p.ext)
      d.sync.markLocal(p.hash)
      return { ...p, stored: true }
    },
  }
  setCustomPaperHost(host)
  return host
}
