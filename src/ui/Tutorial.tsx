// First-use tutorial (epic 84): one overlay per screen that blurs everything but the target of the current step.
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { useI18n, type Key } from '../i18n'
import { markTour, tourSeen, type Tour } from '../storage/hints'

// A step points at the first of `targets` (data-tour values) on screen; with none it is left out.
const STEPS: Record<Tour, readonly { targets: readonly string[]; text: Key }[]> = {
  library: [
    { targets: ['new-note'], text: 'tour.library.new' },
    { targets: ['folder-card', 'folder-row', 'new-note'], text: 'tour.library.folders' },
    { targets: ['search'], text: 'tour.library.search' },
    { targets: ['market-entry'], text: 'tour.library.market' },
  ],
  editor: [
    { targets: ['tool-button', 'tools'], text: 'tour.editor.tools' },
    { targets: ['undo'], text: 'tour.editor.undo' },
    { targets: ['pages'], text: 'tour.editor.pages' },
    { targets: ['more'], text: 'tour.editor.more' },
  ],
  market: [
    { targets: ['market-list'], text: 'tour.market.list' },
    { targets: ['market-card'], text: 'tour.market.card' },
    { targets: ['market-upload'], text: 'tour.market.upload' },
  ],
}

// A dialog that is not the tutorial itself.
const otherDialog = (own: Element | null) => [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')].find((d) => d !== own)

type Box = [left: number, top: number, width: number, height: number]

function boxOf(target: string): Box | null {
  const r = document.querySelector(`[data-tour="${target}"]`)?.getBoundingClientRect()
  if (!r || r.width <= 0 || r.height <= 0 || r.right <= 0 || r.bottom <= 0 || r.left >= window.innerWidth || r.top >= window.innerHeight) return null
  return [r.left, r.top, r.width, r.height]
}

export function Tutorial({ screen }: { screen: Tour }) {
  const { t } = useI18n()
  const [done, setDone] = useState(() => tourSeen(screen))
  const [measured, setMeasured] = useState('[]')
  const [step, setStep] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const textId = useId()

  // Measured again when the screen changes: the highlight follows resizes, scrolling and content that arrives late.
  useEffect(() => {
    if (done) return
    const measure = () => {
      // Another dialog goes first: close (not seen) until it is gone. Ours is modal, so theirs is inert and could not take focus.
      const other = otherDialog(dialog.current)
      if (other) {
        if (dialog.current?.open) {
          dialog.current.close()
          if (!other.contains(document.activeElement)) other.querySelector<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')?.focus()
        }
        return setMeasured('[]')
      }
      setMeasured(JSON.stringify(STEPS[screen].map((s) => s.targets.map(boxOf).find(Boolean) ?? null)))
    }
    measure()
    const watch = new MutationObserver(measure)
    watch.observe(document.body, { subtree: true, childList: true, attributes: true })
    // `load`: an image that arrives moves things without changing the tree.
    const events = ['resize', 'scroll', 'load']
    for (const e of events) window.addEventListener(e, measure, true)
    return () => {
      watch.disconnect()
      for (const e of events) window.removeEventListener(e, measure, true)
    }
  }, [done, screen])

  const boxes = JSON.parse(measured) as (Box | null)[]
  const present = boxes.flatMap((b, i) => (b ? [i] : []))
  const current = present.find((i) => i >= step) ?? present.at(-1)
  const open = !done && current !== undefined

  useLayoutEffect(() => {
    if (!open) return
    const opener = document.activeElement as HTMLElement | null
    const own = dialog.current!
    own.showModal()
    next.current!.focus()
    // Nothing behind scrolls or zooms: a target that moved away would drop its step. A card with large text still scrolls.
    const block = (e: Event) => {
      const card = (e.target as Element).closest('.tour-card')
      if (card && card.scrollHeight > card.clientHeight) return
      e.preventDefault()
      e.stopPropagation()
    }
    for (const type of ['wheel', 'touchmove']) own.addEventListener(type, block, { passive: false })
    return () => {
      own.close()
      if (opener?.isConnected && !otherDialog(own)) opener.focus()
    }
  }, [open])

  if (!open) return null
  const finish = () => {
    markTour(screen)
    setDone(true)
  }
  const last = current === present.at(-1)
  const [left, top, width, height] = boxes[current]!
  const pad = 4
  const [l, tp, r, b] = [left - pad, top - pad, left + width + pad, top + height + pad]
  const below = window.innerHeight - b >= tp
  const x = left + width / 2

  return (
    <dialog
      ref={dialog}
      className="tour"
      aria-modal="true"
      aria-labelledby={textId}
      onCancel={(e) => (e.preventDefault(), finish())}
      onKeyDown={(e) => {
        e.stopPropagation() // the screen's shortcuts stay out
        if (/^(Arrow|Page|Home$|End$)/.test(e.key)) e.preventDefault() // no scrolling by key either
        if (e.key !== 'Escape') return
        e.preventDefault()
        finish()
      }}
    >
      {/* No animation, so reduced motion needs no rule of its own. */}
      <div className="tour-shade" style={{ clipPath: `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${l}px ${tp}px, ${r}px ${tp}px, ${r}px ${b}px, ${l}px ${b}px, ${l}px ${tp}px)` }} />
      <div className="tour-hole" aria-hidden="true" style={{ left: l, top: tp, width: r - l, height: b - tp }} />
      <div className={below ? 'tour-card is-below' : 'tour-card is-above'} style={{ '--tour-x': `${x}px`, '--tour-edge': `${below ? b : window.innerHeight - tp}px` } as CSSProperties}>
        <p id={textId} aria-live="polite">
          <span className="sr-only">{`${present.indexOf(current) + 1}/${present.length}, `}</span>
          {t(STEPS[screen][current]!.text)}
        </p>
        <div className="tour-actions">
          <button type="button" className="btn" onClick={finish}>
            {t('tour.skip')}
          </button>
          <button ref={next} type="button" className="btn btn-primary" onClick={last ? finish : () => setStep(current + 1)}>
            {t(last ? 'tour.done' : 'tour.next')}
          </button>
        </div>
      </div>
      <svg className={below ? 'tour-arrow is-below' : 'tour-arrow is-above'} aria-hidden="true" viewBox="0 0 16 48" style={{ left: x - 8, top: below ? b : tp - 48 }}>
        <path d="M8 48V3M1 11l7-8 7 8" />
      </svg>
    </dialog>
  )
}
