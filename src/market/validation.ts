// Upload checks of spec/market.md (market.brush, market.image, market.text). Pure, except that
// the icon check needs DOMParser. The server runs the same checks and its result is the one that counts.
import { libraryKey } from '../library/libraryRules'
import { brushPackageCheck } from '../model/brushAdvanced'
import { customAccept } from '../model/customRules'
import type { DiaryPaper } from '../model/marketRecord'
import { PDF_HEAD_HEX, type PdfParse, pdfImport } from '../model/pdfRules'
import { validateToolIcon } from '../model/toolIcon'

export const MARKET_BRUSH_BYTES = 5_242_880
export const MARKET_BRUSH_UNPACKED_BYTES = 16_777_216

export const MARKET_DIARY_BYTES = 20_971_520

/** The page marks of a diary: page numbers from 0. */
export type DiaryMarks = { cover: number | null; papers: number[] }

const fail = <E extends string>(error: E) => ({ ok: false as const, error })

/** `market.brush`: `unpackedSize` is the byte count after gunzip. */
export function marketBrush(i: Parameters<typeof brushPackageCheck>[0] & { unpackedSize: number }) {
  if (i.gzipSize > MARKET_BRUSH_BYTES || i.unpackedSize > MARKET_BRUSH_UNPACKED_BYTES) return fail('tooLarge')
  const r = brushPackageCheck(i)
  const json = i.json as Record<string, unknown>
  if (!r.ok || !Object.hasOwn(json, 'icon')) return r
  const icon = typeof json.icon === 'string' ? validateToolIcon(json.icon) : { ok: false as const, code: 'notString' }
  return icon.ok ? r : { ...fail('badIcon'), reason: icon.code }
}

/** `market.image`: a paper or cover file or a photo (`image`), and the photo count (`photos`). */
export function marketImage(i: { fn: 'image'; head: string; size: number; width: number; height: number } | { fn: 'photos'; count: number }) {
  if (i.fn === 'photos') return i.count >= 1 && i.count <= 5 ? { ok: true as const } : fail('badPhotoCount')
  const r = customAccept({ ...i, count: 0 })
  return 'error' in r ? fail(r.error) : { ok: true as const, ext: r.ext }
}

// Control characters, line and paragraph separators, lone surrogates.
const CONTROL = /[\x00-\x1f\x7f-\x9f\u2028\u2029\p{Cs}]/u
const EDGE = '[\\t-\\r \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]+'
const TRIM = new RegExp(`^${EDGE}|${EDGE}$`, 'g')
const NICKNAME = /^[\p{L}\p{Nd}_-]{2,20}$/u
const FILLER = /[\u115f\u1160\u3164\uffa0]/

/** `market.text`: title, description, nickname and comment; `value` is the stored form. */
export function marketText(i: { fn: 'title' | 'description' | 'nickname' | 'comment'; value: unknown }) {
  const error = ({ title: 'badTitle', description: 'badDescription', nickname: 'badNickname', comment: 'badComment' } as const)[i.fn]
  if (typeof i.value !== 'string') return fail(error)
  if (i.fn === 'title') {
    const value = i.value.replace(TRIM, '')
    const n = [...value].length
    return n >= 1 && n <= 60 && !CONTROL.test(value) ? { ok: true as const, value } : fail(error)
  }
  if (i.fn === 'description') {
    const value = i.value
    return [...value].length <= 1000 && !CONTROL.test(value.replace(/[\t\n\r]/g, '')) ? { ok: true as const, value } : fail(error)
  }
  if (i.fn === 'comment') {
    const value = i.value.replace(TRIM, '')
    const n = [...value].length
    return n >= 1 && n <= 500 && !CONTROL.test(value.replace(/[\t\n\r]/g, '')) ? { ok: true as const, value } : fail(error)
  }
  const value = i.value.normalize('NFC')
  return NICKNAME.test(value) && !FILLER.test(value) ? { ok: true as const, value, key: libraryKey(value) } : fail(error)
}

/** `market.diary`: the PDF and the page marks. */
export function marketDiary(i: { size: number; head: string; parse: PdfParse; pages: DiaryMarks }) {
  if (i.head !== PDF_HEAD_HEX) return fail('notPdf')
  if (i.size > MARKET_DIARY_BYTES) return fail('tooLarge')
  const pdf = pdfImport({ fileName: '', size: i.size, head: i.head, sha256: '', parse: i.parse })
  if ('error' in pdf) return fail(pdf.error)
  const n = pdf.pages.length
  const { cover, papers } = i.pages
  if ([...(cover === null ? [] : [cover]), ...papers].some((p) => p < 0 || p >= n)) return fail('pageOutOfRange')
  if (new Set(papers).size !== papers.length) return fail('pageDuplicate')
  if (papers.some((p, at) => at > 0 && p < papers[at - 1]!)) return fail('pageOrder')
  const entries: DiaryPaper[] = papers.map((page) => {
    const { width, height, background } = pdf.pages[page]!
    const { box, rotate, userUnit } = background as unknown as DiaryPaper
    return { page, box, rotate, userUnit, width, height }
  })
  return { ok: true as const, pageCount: n, cover, papers: entries }
}
