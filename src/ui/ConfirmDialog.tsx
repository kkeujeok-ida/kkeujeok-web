import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

interface Props {
  body: ReactNode
  confirmLabel: string
  cancelLabel: string
  destructive?: boolean
  busy?: boolean
  /** The first press only changes the confirm label to this; the second press confirms (UX-DR47). */
  armedLabel?: string
  error?: ReactNode
  onConfirm: () => void
  onCancel: () => void
}

// Modal confirmation. Focus starts on Cancel, is trapped inside, Esc cancels.
// The caller puts focus back on the button that opened it.
export function ConfirmDialog({ body, confirmLabel, cancelLabel, destructive, busy, armedLabel, error, onConfirm, onCancel }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const bodyId = useId()
  const [armed, setArmed] = useState(false)
  const press = () => {
    if (busy) return
    if (armedLabel && !armed) setArmed(true)
    else {
      setArmed(false) // a failed run must leave the first state, not an armed button
      onConfirm()
    }
  }
  // An armed button left alone relaxes after about 5 s.
  useEffect(() => {
    if (!armed) return
    const timer = setTimeout(() => setArmed(false), 5000)
    return () => clearTimeout(timer)
  }, [armed])
  useEffect(() => cancel.current?.focus(), [])
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      if (!busy) onCancel()
    } else if (e.key === 'Tab') {
      const items = [...box.current!.querySelectorAll<HTMLElement>('button')]
      const i = items.indexOf(document.activeElement as HTMLElement)
      const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i + 1) % items.length
      e.preventDefault()
      items[next]?.focus()
    }
  }
  // aria-disabled, not disabled: a disabled button would drop focus out of the trap.
  return (
    <div className="dialog-scrim" onKeyDown={onKeyDown}>
      <div ref={box} className="dialog" role="dialog" aria-modal="true" aria-describedby={bodyId} aria-label={confirmLabel}>
        <p id={bodyId}>{body}</p>
        <div aria-live="polite" className="dialog-error">
          {error}
        </div>
        <div className="dialog-actions">
          <button ref={cancel} type="button" className="btn" aria-disabled={busy} onClick={() => !busy && onCancel()}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={destructive ? 'btn btn-destructive' : 'btn'}
            aria-disabled={busy}
            aria-busy={busy}
            onClick={press}
          >
            {armedLabel && armed && !error ? armedLabel : confirmLabel}
          </button>
          <span className="sr-only" role="status">
            {armedLabel && armed && !error ? armedLabel : ''}
          </span>
        </div>
      </div>
    </div>
  )
}
