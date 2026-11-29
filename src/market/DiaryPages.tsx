// The page thumbnails of a diary PDF in the upload popup, each with its cover and paper marks.
import { useEffect, useRef, useState } from 'react'
import { fmt, useI18n } from '../i18n'
import { openPdf, renderPdfPage, type PdfDoc } from '../render/pdfThumb'
import type { DiaryMarks } from './validation'

const SIDE = 160 // px, long side of a thumbnail

/** The PDF of `file`; null until read, and when it cannot be read (the marks stay usable without pictures). */
function useDoc(file: Blob) {
  const [doc, setDoc] = useState<PdfDoc | null>(null)
  useEffect(() => {
    let live = true
    let made: PdfDoc | null = null
    void (async () => {
      made = await openPdf(new Uint8Array(await file.arrayBuffer()))
      if (live) setDoc(made)
      else void made.loadingTask.destroy()
    })().catch(() => {})
    return () => {
      live = false
      setDoc(null)
      void made?.loadingTask.destroy()
    }
  }, [file])
  return doc
}

/** Drawn only once (nearly) in view: a diary may have 500 pages. */
function Thumb({ doc, index }: { doc: PdfDoc | null; index: number }) {
  const box = useRef<HTMLSpanElement>(null)
  const [seen, setSeen] = useState(typeof IntersectionObserver !== 'function')
  useEffect(() => {
    if (!box.current || typeof IntersectionObserver !== 'function') return
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: '200px' })
    io.observe(box.current)
    return () => io.disconnect()
  }, [])
  useEffect(() => {
    if (!doc || !seen) return
    let live = true
    const fit = (w: number, h: number): [number, number] => [Math.max(1, Math.round((w * SIDE) / Math.max(w, h))), Math.max(1, Math.round((h * SIDE) / Math.max(w, h)))]
    void renderPdfPage(doc, index, fit)
      .then((c) => live && c && box.current?.replaceChildren(c))
      .catch(() => {})
    return () => void (live = false)
  }, [doc, index, seen])
  return <span ref={box} className="market-page-thumb" aria-hidden="true" />
}

export function DiaryPages({ file, pageCount, marks, onChange }: { file: Blob; pageCount: number; marks: DiaryMarks; onChange: (marks: DiaryMarks) => void }) {
  const { t } = useI18n()
  const doc = useDoc(file)
  const paper = (i: number, on: boolean) => (on ? [...marks.papers, i].sort((a, b) => a - b) : marks.papers.filter((p) => p !== i))
  return (
    <fieldset>
      <legend>{t('market.upload.pages')}</legend>
      <p className="market-card-meta">{t('market.upload.pagesHint')}</p>
      <ol className="market-pages">
        {Array.from({ length: pageCount }, (_, i) => {
          const name = fmt(t('market.upload.pageN'), { n: i + 1 })
          return (
            <li key={i}>
              <Thumb doc={doc} index={i} />
              <span>{name}</span>
              <label className="market-choice">
                <input type="checkbox" aria-label={`${name} ${t('market.upload.markCover')}`} checked={marks.cover === i} onChange={(e) => onChange({ ...marks, cover: e.target.checked ? i : null })} />
                {t('market.upload.markCover')}
              </label>
              <label className="market-choice">
                <input type="checkbox" aria-label={`${name} ${t('market.upload.markPaper')}`} checked={marks.papers.includes(i)} onChange={(e) => onChange({ ...marks, papers: paper(i, e.target.checked) })} />
                {t('market.upload.markPaper')}
              </label>
            </li>
          )
        })}
      </ol>
    </fieldset>
  )
}
