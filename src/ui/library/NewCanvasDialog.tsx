import { useEffect, useId, useRef, useState } from 'react'
import { fmt, useI18n } from '../../i18n'
import { CANVAS_MAX_SIDE, CANVAS_MIN_SIDE, CANVAS_PRESETS, CANVAS_PRESET_NAMES, canvasSize } from '../../model/canvasRules'
import { CUSTOM_MAX, RECENT_MAX, pushSize, readSizes, writeSizes, type Size } from '../../storage/canvasSizes'
import { CANVAS_DEFAULT_NAME, MAX_TITLE_LENGTH, normalizeTitle } from '../../model/noteTitle'

type Props = {
  /** Resolves false when the canvas could not be saved. */
  onCreate: (v: { title: string; width: number; height: number; background: unknown }) => Promise<boolean>
  onClose: () => void
  /** Titles of the notes on this device, for the placeholder number. */
  existingTitles?: readonly string[]
}

const WHITE = '#ffffff'
// An empty or non-numeric field is `invalid`; "12.5" parses and fails by the rule (`notInteger`).
const num = (v: string) => (v.trim() === '' ? NaN : Number(v))

// Story 33.3: modal sheet like NewNoteDialog (focus starts on the title and is trapped; Esc and [cancel] do nothing while saving).
export function NewCanvasDialog({ onCreate, onClose, existingTitles = [] }: Props) {
  const { t } = useI18n()
  const [title, setTitle] = useState('')
  const [w, setW] = useState('1080')
  const [h, setH] = useState('1080')
  const [sizes, setSizes] = useState(readSizes)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const busyRef = useRef(false)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const composing = useRef(false)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const ids = { head: useId(), title: useId(), w: useId(), h: useId(), size: useId() }
  useEffect(() => input.current?.focus(), [])
  const cap = (v: string) => ([...v].length > MAX_TITLE_LENGTH ? [...v].slice(0, MAX_TITLE_LENGTH).join('') : v)

  const valid = canvasSize(num(w), num(h)).ok
  // Each side is judged on its own (the other one is a known-good value) so both fields show their error.
  const sideError = (v: string) => {
    const r = canvasSize(num(v), CANVAS_MIN_SIDE)
    if (r.ok) return ''
    return r.reason === 'tooSmall' ? fmt(t('canvas.sizeTooSmall'), { n: CANVAS_MIN_SIDE }) : r.reason === 'tooLarge' ? fmt(t('canvas.sizeTooLarge'), { n: CANVAS_MAX_SIDE }) : t('canvas.sizeInvalid')
  }

  async function submit() {
    if (busyRef.current || !valid) return
    busyRef.current = true
    setBusy(true)
    setFailed(false)
    let ok = false
    try {
      ok = await onCreate({ title, width: num(w), height: num(h), background: { type: 'color', value: WHITE } })
      if (ok) writeSizes({ ...sizes, recent: pushSize(sizes.recent, [num(w), num(h)], RECENT_MAX) })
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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Escape') {
        e.preventDefault()
        if (!busyRef.current) onCloseRef.current()
      } else if (e.key === 'Tab') {
        const stops = [...box.current!.querySelectorAll<HTMLElement>('input:not([type="radio"]):not(:disabled), input[type="radio"]:checked:not(:disabled), button')]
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

  const isPreset = (c: Size) => CANVAS_PRESETS.some(([pw, ph]) => pw === c[0] && ph === c[1])
  const addCustom = () => {
    const next = { ...sizes, custom: pushSize(sizes.custom, [num(w), num(h)], CUSTOM_MAX) }
    setSizes(next)
    writeSizes(next)
  }
  const radio = ([pw, ph]: Size, name?: string) => (
    <label key={`${pw}x${ph}`} className="option">
      <input type="radio" name={ids.size} checked={num(w) === pw && num(h) === ph} disabled={busy} onChange={() => (setW(String(pw)), setH(String(ph)))} />
      {pw}×{ph} {name && <span className="canvas-preset-name">({name})</span>}
    </label>
  )

  const side = (id: string, label: string, v: string, set: (s: string) => void) => {
    const err = sideError(v)
    return (
      <div className="field">
        <label htmlFor={id}>{label}</label>
        <input
          id={id}
          type="text"
          inputMode="numeric"
          className="field-input"
          value={v}
          readOnly={busy}
          autoComplete="off"
          aria-invalid={err ? true : undefined}
          aria-describedby={`${id}-err`}
          onChange={(e) => (setFailed(false), set(e.target.value))}
        />
        <span id={`${id}-err`} className="dialog-error" aria-live="polite">
          {err}
        </span>
      </div>
    )
  }

  return (
    <div
      className="dialog-scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div ref={box} className="dialog new-note" role="dialog" aria-modal="true" aria-labelledby={ids.head}>
        <h2 id={ids.head} className="dialog-title">
          {t('library.newCanvas')}
        </h2>
        <div className="field">
          <label htmlFor={ids.title}>{t('library.noteTitle')}</label>
          <input
            ref={input}
            id={ids.title}
            type="text"
            className="field-input"
            placeholder={normalizeTitle('', existingTitles, CANVAS_DEFAULT_NAME) ?? ''}
            value={title}
            readOnly={busy}
            autoComplete="off"
            onCompositionStart={() => (composing.current = true)}
            onCompositionEnd={(e) => {
              composing.current = false
              setTitle(cap(e.currentTarget.value))
            }}
            onChange={(e) => (setFailed(false), setTitle(composing.current ? e.target.value : cap(e.target.value)))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault()
                void submit()
              }
            }}
          />
        </div>
        <fieldset className="settings-group">
          <legend>{t('canvas.size')}</legend>
          {CANVAS_PRESETS.map(([pw, ph], i) => radio([pw, ph], CANVAS_PRESET_NAMES[i]))}
          {sizes.custom.filter((c) => !isPreset(c)).map((c) => radio(c))}
          {sizes.recent.filter((c) => !isPreset(c) && !sizes.custom.some((x) => x[0] === c[0] && x[1] === c[1])).length > 0 && <div className="canvas-recent-caption">{t('canvas.recent')}</div>}
          {sizes.recent.filter((c) => !isPreset(c) && !sizes.custom.some((x) => x[0] === c[0] && x[1] === c[1])).map((c) => radio(c))}
          <div className="canvas-sizes">
            {side(ids.w, t('canvas.width'), w, setW)}
            <button type="button" className="canvas-swap" disabled={busy} aria-label={t('canvas.swap')} title={t('canvas.swap')} onClick={() => (setW(h), setH(w))}>
              <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
                <path d="M6.99 11L3 15l3.99 4v-3H14v-2H6.99v-3zM21 9l-3.99-4v3H10v2h7.01v3L21 9z" />
              </svg>
            </button>
            {side(ids.h, t('canvas.height'), h, setH)}
            <button type="button" className="canvas-swap" disabled={busy || !valid || isPreset([num(w), num(h)]) || sizes.custom.length >= CUSTOM_MAX} aria-label={t('canvas.addCustom')} title={t('canvas.addCustom')} onClick={addCustom}>
              +
            </button>
          </div>
        </fieldset>
        <div aria-live="polite" className="dialog-error">
          {failed && t('library.saveFailed')}
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn btn-outlined" aria-disabled={busy} onClick={close}>
            {t('dialog.cancel')}
          </button>
          <button type="button" className="btn btn-primary" aria-disabled={busy || !valid} aria-busy={busy} onClick={() => void submit()}>
            {t('library.create')}
          </button>
        </div>
      </div>
    </div>
  )
}
