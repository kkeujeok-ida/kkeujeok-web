import { useEffect, useId, useRef, useState } from 'react'
import { useI18n, type Key } from '../../i18n'
import { BACKGROUNDS, PAPERS, type Paper } from '../../model/note'
import { MAX_TITLE_LENGTH } from '../../model/noteTitle'
import { CoverRadios } from './CoverArt'
import { UserImageTiles, type UserHost } from './UserImages'
import { useArtShown } from './useArtShown'
import { pageBackground } from '../../render/pageBackground'
import { ORIENTATIONS, type Background, type NewNoteDefaults, type Orientation } from '../../storage/newNoteDefaults'

const BACKGROUND_LABEL: Record<(typeof BACKGROUNDS)[number], Key> = {
  plain: 'library.background.plain',
  lined: 'library.background.lined',
  grid: 'library.background.grid',
  dot: 'library.background.dot',
  'grid-s': 'library.background.grid-s',
  'dot-s': 'library.background.dot-s',
  cornell: 'library.background.cornell',
  'cornell-lined': 'library.background.cornell-lined',
  'lined-wide': 'library.background.lined-wide',
}
const ORIENTATION_LABEL: Record<(typeof ORIENTATIONS)[number], Key> = {
  portrait: 'library.orientation.portrait',
  landscape: 'library.orientation.landscape',
}

const PREVIEW_LONG = 72 // css px of the long side; the page keeps its A4 proportions

/** The page background drawn small, so the choice is seen rather than read. Hairlines stay one pixel. */
function BackgroundPreview({ kind, orientation, paper }: { kind: string; orientation: Orientation; paper: Paper }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const landscape = orientation === 'landscape'
  const pageW = landscape ? 842 : 595
  const pageH = landscape ? 595 : 842
  const w = Math.round(landscape ? PREVIEW_LONG : (PREVIEW_LONG * pageW) / pageH)
  const h = Math.round(landscape ? (PREVIEW_LONG * pageH) / pageW : PREVIEW_LONG)
  useEffect(() => {
    const c = ref.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return // no canvas (a test DOM): an empty tile
    const dpr = globalThis.devicePixelRatio > 0 ? globalThis.devicePixelRatio : 1
    c.width = Math.round(w * dpr)
    c.height = Math.round(h * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const bg = pageBackground(kind, pageW, pageH, paper)
    const k = w / pageW
    ctx.fillStyle = bg.paper
    ctx.fillRect(0, 0, w, h)
    ctx.strokeStyle = bg.lineColor
    ctx.lineWidth = 1
    ctx.beginPath()
    for (const [x1, y1, x2, y2] of bg.lines) {
      ctx.moveTo(x1! * k, y1! * k)
      ctx.lineTo(x2! * k, y2! * k)
    }
    ctx.stroke()
    ctx.fillStyle = bg.dotColor
    ctx.beginPath()
    for (const [x, y] of bg.dots) {
      ctx.moveTo(x! * k + 1, y! * k)
      ctx.arc(x! * k, y! * k, 1, 0, Math.PI * 2)
    }
    ctx.fill()
  }, [kind, paper, pageW, pageH, w, h])
  return <canvas ref={ref} className="bg-preview" style={{ width: w, height: h }} aria-hidden="true" />
}

type Props = {
  defaults: NewNoteDefaults
  images?: UserHost
  /** Resolves false when the note could not be saved. */
  onCreate: (v: { title: string; background: Background; orientation: Orientation; paper: Paper; coverId: string | null; customPaper: string | null }) => Promise<boolean>
  onClose: () => void
}

// Modal sheet. Focus starts on the title and is trapped inside. While a save is
// running the buttons are aria-disabled (not disabled, so focus stays in the trap)
// and Esc, [cancel] and an outside press do nothing.
export function NewNoteDialog({ defaults, images, onCreate, onClose }: Props) {
  const { t } = useI18n()
  const [title, setTitle] = useState('')
  const shown = useArtShown('paper')
  const [background, setBackground] = useState<Background>(() => (shown(defaults.background) ? defaults.background : 'plain'))
  const [orientation, setOrientation] = useState<Orientation>(defaults.orientation)
  const [paper, setPaper] = useState<Paper>(defaults.paper)
  const [coverId, setCoverId] = useState<string | null>(null)
  const [customPaper, setCustomPaper] = useState<string | null>(null) // a user paper instead of a paper color
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const busyRef = useRef(false)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const ids = { head: useId(), title: useId(), bg: useId(), paper: useId(), or: useId(), cover: useId() }
  const composing = useRef(false)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useEffect(() => input.current?.focus(), [])
  const cap = (v: string) => {
    // Counted in code points, so an emoji is one character.
    const cps = [...v]
    return cps.length > MAX_TITLE_LENGTH ? cps.slice(0, MAX_TITLE_LENGTH).join('') : v
  }

  async function submit() {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setFailed(false)
    let ok = false
    try {
      ok = await onCreate({ title, background, orientation, paper, coverId, customPaper })
    } catch {
      ok = false
    }
    busyRef.current = false
    setBusy(false)
    if (!ok) setFailed(true)
  }

  const close = () => {
    if (!busyRef.current) onClose()
  }

  // On the document, so Esc and Tab also work when focus has fallen out of the sheet.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return // IME owns the key
      if (e.key === 'Escape') {
        e.preventDefault()
        if (!busyRef.current) onCloseRef.current()
      } else if (e.key === 'Tab') {
        // Wrap only at the ends; radios are one tab stop per group.
        const stops = [
          ...box.current!.querySelectorAll<HTMLElement>(
            'input:not([type="radio"]):not(:disabled), input[type="radio"]:checked:not(:disabled), button',
          ),
        ]
        const first = stops[0]
        const last = stops[stops.length - 1]
        const at = document.activeElement
        if (!box.current!.contains(at) || (e.shiftKey && at === first) || (!e.shiftKey && at === last)) {
          e.preventDefault()
          ;(e.shiftKey ? last : first)?.focus()
        }
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <div
      className="dialog-scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div ref={box} className="dialog new-note" role="dialog" aria-modal="true" aria-labelledby={ids.head}>
        <h2 id={ids.head} className="dialog-title">
          {t('library.newNote')}
        </h2>
        <div className="field">
          <label htmlFor={ids.title}>{t('library.noteTitle')}</label>
          <input
            ref={input}
            id={ids.title}
            type="text"
            className="field-input"
            value={title}
            readOnly={busy}
            autoComplete="off"
            onCompositionStart={() => (composing.current = true)}
            onCompositionEnd={(e) => {
              composing.current = false
              setTitle(cap(e.currentTarget.value))
            }}
            onChange={(e) => {
              setFailed(false)
              // Cutting mid-composition would break the IME; compositionend cuts.
              setTitle(composing.current ? e.target.value : cap(e.target.value))
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault()
                void submit()
              }
            }}
          />
        </div>
        <fieldset className="settings-group bg-group">
          <legend>{t('library.pageBackground')}</legend>
          <UserImageTiles kind="paper" part="add" images={images} name={ids.bg} disabled={busy} isSelected={(h) => customPaper === h} onPick={(h) => (setFailed(false), setCustomPaper(h))} />
          {BACKGROUNDS.filter((b) => shown(b, background === b)).map((b) => (
            <label key={b} className="option option-tile">
              <input
                type="radio"
                name={ids.bg}
                value={b}
                checked={!customPaper && background === b}
                disabled={busy}
                onChange={() => {
                  setFailed(false)
                  setCustomPaper(null)
                  setBackground(b)
                }}
              />
              <BackgroundPreview kind={b} orientation={orientation} paper={paper} />
              {t(BACKGROUND_LABEL[b])}
            </label>
          ))}
          <UserImageTiles
            kind="paper"
            part="list"
            images={images}
            name={ids.bg}
            disabled={busy}
            isSelected={(h) => customPaper === h}
            onPick={(h) => (setFailed(false), setCustomPaper(h))}
            onRemoved={(h) => setCustomPaper((c) => (c === h ? null : c))}
          />
        </fieldset>
        <fieldset className="settings-group bg-group">
          <legend>{t('library.paper')}</legend>
          {PAPERS.map((p) => (
            <label key={p} className="option option-tile">
              <input
                type="radio"
                name={ids.paper}
                value={p}
                checked={!customPaper && paper === p}
                disabled={busy}
                onChange={() => {
                  setFailed(false)
                  setCustomPaper(null)
                  setPaper(p)
                }}
              />
              <BackgroundPreview kind={background} orientation={orientation} paper={p} />
              {t(`library.paper.${p}`)}
            </label>
          ))}
          {!customPaper && paper === 'black' && <p className="one-line-hint">{t('library.paper.blackHint')}</p>}
        </fieldset>
        <CoverRadios
          name={ids.cover}
          value={coverId}
          disabled={busy}
          images={images}
          onChange={(id) => (setFailed(false), setCoverId(id))}
          onEnter={() => void submit()}
        />
        <fieldset className="settings-group">
          <legend>{t('library.pageOrientation')}</legend>
          {ORIENTATIONS.map((o) => (
            <label key={o} className="option">
              <input
                type="radio"
                name={ids.or}
                value={o}
                checked={orientation === o}
                disabled={busy}
                onChange={() => {
                  setFailed(false)
                  setOrientation(o)
                }}
              />
              {t(ORIENTATION_LABEL[o])}
            </label>
          ))}
        </fieldset>
        <div aria-live="polite" className="dialog-error">
          {failed && t('library.saveFailed')}
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn btn-outlined" aria-disabled={busy} onClick={close}>
            {t('dialog.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            aria-disabled={busy}
            aria-busy={busy}
            onClick={() => void submit()}
          >
            {t('library.create')}
          </button>
        </div>
      </div>
    </div>
  )
}
