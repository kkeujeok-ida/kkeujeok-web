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

// The look follows the Android overlay (lib/ui/tutorial.dart).
const PAD = 4
const THIN = 96 // targets no thicker are buttons or bars; above it, cards and lists
const MARGIN = 16
const GAP = 96 // room for the arrow's swing
const CARD = 336
const MIN_CARD = 144
/** The first handle of each curve, as shares of the way to the tip, and how far the last handle stands off it. */
const ARROWS = [
  { x: 0, y: 0.9, tip: 0.9 }, // an S
  { x: -0.35, y: 0.7, tip: 0.6 }, // starts away from the target
  { x: 0.1, y: 0.5, tip: 1.1 }, // drops in late
]

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max)

/** The lit area: a circle for a button, a stadium that holds all of a bar, a plain margin around anything bigger. */
export function holeAround([left, top, width, height]: Box): Box {
  let [l, t, w, h] = [left - PAD, top - PAD, width + PAD * 2, height + PAD * 2]
  if (Math.min(width, height) > THIN) return [l, t, w, h]
  if (Math.max(w, h) <= Math.min(w, h) * 1.5) {
    const d = Math.max(w, h)
    return [l + (w - d) / 2, t + (h - d) / 2, d, d]
  }
  // Longer ends so the round caps do not cut the target's corners.
  const cap = Math.min(w, h) / 2
  const extra = cap - Math.sqrt(cap * cap - (Math.min(width, height) / 2) ** 2)
  if (w > h) [l, w] = [l - extra, w + extra * 2]
  else [t, h] = [t - extra, h + extra * 2]
  return [l, t, w, h]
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
  const nth = present.indexOf(current)
  const count = `${nth + 1}/${present.length}`
  const [vw, vh] = [window.innerWidth, window.innerHeight]
  // A full-width row would otherwise lose its round end off screen.
  const [hl, ht, hw, hh] = holeAround(boxes[current]!)
  const [l, tp, r, b] = [Math.max(hl, 2), Math.max(ht, 2), Math.min(hl + hw, vw - 2), Math.min(ht + hh, vh - 2)]
  const big = Math.min(r - l, b - tp) > THIN + PAD * 2
  const radius = big ? 24 : Math.min(r - l, b - tp) / 2
  const below = vh - b >= tp
  const cx = (l + r) / 2
  const width = Math.min(CARD, vw - MARGIN * 2)
  // Off-centre from the target, toward the middle of the screen.
  const left = clamp(cx + (cx < vw / 2 ? 1 : -1) * width * 0.45 - width / 2, MARGIN, vw - MARGIN - width)
  const edge = below ? b : tp
  const dir = below ? 1 : -1
  const offset = Math.min((below ? edge : vh - edge) + GAP, vh - MARGIN - MIN_CARD)
  // One cubic from the card to the target; the last handle is straight above or below the tip.
  const shape = ARROWS[nth % ARROWS.length]!
  const [fx, fy, tx, ty] = [left + width / 2, edge + dir * GAP, cx, edge + dir * PAD]
  const [dx, dy] = [tx - fx, ty - fy]
  const arrow = `M${fx} ${fy}C${clamp(fx + dx * shape.x, 8, vw - 8)} ${fy + dy * shape.y} ${tx} ${ty - dy * shape.tip} ${tx} ${ty}M${tx - 8} ${ty + dir * 8}L${tx} ${ty}L${tx + 8} ${ty + dir * 8}`
  // The shade is everything but the rounded hole.
  const round = `M${l + radius} ${tp}H${r - radius}A${radius} ${radius} 0 0 1 ${r} ${tp + radius}V${b - radius}A${radius} ${radius} 0 0 1 ${r - radius} ${b}H${l + radius}A${radius} ${radius} 0 0 1 ${l} ${b - radius}V${tp + radius}A${radius} ${radius} 0 0 1 ${l + radius} ${tp}Z`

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
      <div className="tour-shade" style={{ clipPath: `path(evenodd, "M0 0H${vw}V${vh}H0Z${round}")` }} />
      <div className="tour-hole" aria-hidden="true" style={{ left: l, top: tp, width: r - l, height: b - tp, borderRadius: radius }} />
      <div className="tour-card" style={{ left, width, [below ? 'top' : 'bottom']: offset, maxHeight: vh - offset - MARGIN } as CSSProperties}>
        <p id={textId} aria-live="polite">
          <span className="sr-only">{`${count}, `}</span>
          {t(STEPS[screen][current]!.text)}
        </p>
        <div className="tour-actions">
          <button type="button" className="btn" onClick={finish}>
            {t('tour.skip')}
          </button>
          <button ref={next} type="button" className="tour-next" onClick={last ? finish : () => setStep(current + 1)}>
            <span>
              {t(last ? 'tour.done' : 'tour.next')}
              {/* Read out with the step text above. */}
              <span aria-hidden="true">{count}</span>
            </span>
          </button>
        </div>
      </div>
      {/* The corner label moves down when the target is in its corner. */}
      <div className={l < MARGIN + 120 && tp < MARGIN + 32 ? 'tour-label is-low' : 'tour-label'}>{t('tour.label')}</div>
      <svg className="tour-arrow" aria-hidden="true">
        <path d={arrow} />
      </svg>
    </dialog>
  )
}
