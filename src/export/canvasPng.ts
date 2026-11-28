// Canvas PNG export (spec canvas.md): the one page at 1x, with a white ground or without (transparent).
import type { Note } from '../model/note'
import { canvasExportSize, canvasGround } from '../model/canvasRules'
import { sharedAssetStore } from '../sync/imageWiring'
import { saveExport } from '../ui/exportNotice'
import { renderPageRaster } from './pageRaster'

/** Over the pixel limit, or the browser could not draw it: the caller asks for a smaller canvas. */
export class CanvasExportTooLarge extends Error {}

export async function exportCanvasPng(note: Note, background: boolean): Promise<void> {
  const scale = 1
  const page = canvasGround(note.pages[0] as unknown as { width: number; height: number; background: unknown }, background)
  const size = canvasExportSize(page.width, page.height, scale, page.background)
  if ('error' in size) throw new CanvasExportTooLarge()
  const bytes = await renderPageRaster(page as never, size.pixelWidth, size.pixelHeight, sharedAssetStore(), { scale, alpha: size.alpha, stickyMarks: false })
  if (!bytes) throw new CanvasExportTooLarge()
  saveExport(`${note.meta.title.replace(/[\/:*?"<>|]/g, '_') || 'canvas'}@${scale}x.png`, bytes as BlobPart, 'image/png')
}
