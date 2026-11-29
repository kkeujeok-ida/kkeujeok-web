import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { fmt, useI18n, type Key } from '../../i18n'
import { BLENDS, MAX_LAYERS, NAME_MAX, onlyLayer, type Layer } from '../../model/layers'
import type { Page } from '../../model/note'
import { StrokePathCache, fitViewport, paintPage } from '../../render/pagePainter'
import { customPaperHost } from '../../render/customPaper'

const THUMB_W = 44
const ICON = {
  add: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
  copy: 'M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z',
  del: 'M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM8 9h8v10H8V9zm7.5-5l-1-1h-5l-1 1H5v2h14V4h-3.5z',
  // an arrow pointing down onto a line: merge into the layer below
  merge: 'M16 13h-3V3h-2v10H8l4 4 4-4zM4 19v2h16v-2H4z',
  eye: 'M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z',
  eyeOff: 'M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46C3.08 8.3 1.78 10.02 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78l3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z',
  grip: 'M11 18c0 1.1-.9 2-2 2s-2-.9-2-2 .9-2 2-2 2 .9 2 2zm-2-8c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0-6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm6 4c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z',
}


/**
 * The layer alone on its page, small. Redrawn once the page's elements have stopped changing (debounced, so a stroke or a zoom never
 * waits for N thumbnails) and only when its own inputs changed (memo).
 */
const Thumb = memo(
  function Thumb({ page, layer }: { page: Page; layer: Layer }) {
    const cv = useRef<HTMLCanvasElement>(null)
    const h = Math.max(8, Math.round((THUMB_W * page.height) / page.width) || 60)
    const [arrived, setArrived] = useState(0) // a custom paper was read
    useEffect(() => customPaperHost(page)?.subscribe(() => setArrived((n) => n + 1)), [page])
    useEffect(() => {
      const id = window.setTimeout(() => {
        const c = cv.current
        let ctx: CanvasRenderingContext2D | null = null
        try {
          ctx = c?.getContext('2d') ?? null
        } catch {
          /* no canvas support: an empty thumbnail */
        }
        if (!c || !ctx) return
        ctx.clearRect(0, 0, c.width, c.height)
        const cache = new StrokePathCache()
        try {
          paintPage(ctx, onlyLayer(page, layer.id), fitViewport(c.width, c.height, page.width, page.height), cache, null, null, customPaperHost(page))
        } catch {
          /* a thumbnail that cannot be drawn stays empty */
        }
        cache.dispose()
      }, 250)
      return () => clearTimeout(id)
      // eslint-disable-next-line react-hooks/exhaustive-deps -- the page is read through its elements, layers and size
    }, [page.elements, page.layers, page.width, page.height, layer.id, h, arrived])
    return <canvas ref={cv} className="layer-thumb" width={THUMB_W} height={h} aria-hidden="true" />
  },
  (a, b) => a.page.elements === b.page.elements && a.page.layers === b.page.layers && a.page.width === b.page.width && a.page.height === b.page.height && a.layer.id === b.layer.id,
)

const cut = (s: string) => [...s].slice(0, NAME_MAX).join('')
const sameLayers = (a: Layer[], b: Layer[]) => a.length === b.length && a.every((l, i) => l.id === b[i]!.id && l.name === b[i]!.name && l.visible === b[i]!.visible && l.opacity === b[i]!.opacity && l.blend === b[i]!.blend)

type Props = {
  /** Bottom first, as in the file. */
  layers: Layer[]
  active: string
  page: Page
  readOnly: boolean
  onActive: (id: string) => void
  onAdd: () => void
  onDuplicate: (id: string) => void
  onDelete: (id: string) => void
  onMergeDown: (id: string) => void
  onMove: (id: string, index: number) => void
  onRename: (id: string, name: string) => void
  onVisible: (id: string, visible: boolean) => void
  onOpacity: (id: string, opacity: number) => void
  onBlend: (id: string, blend: string) => void
  onClose: () => void
}

/**
 * The layer panel (spec/layers.md): a column of layer thumbnails (eye top right, the opacity number under it) and one "+" button.
 * A thumbnail opens a bubble to the left of the panel: name, blend, opacity, duplicate, merge down, delete. Reorder by dragging the grip
 * (Alt+Up/Down on it too). Every change is one op by the owner. Memoised on what it shows, so the editor's pan and zoom renders skip it.
 */
export const LayerPanel = memo(LayerPanelView, (a, b) => a.page === b.page && a.active === b.active && a.readOnly === b.readOnly && sameLayers(a.layers, b.layers))

function LayerPanelView({ layers, active, page, readOnly, onActive, onAdd, onDuplicate, onDelete, onMergeDown, onMove, onRename, onVisible, onOpacity, onBlend, onClose }: Props) {
  const { t } = useI18n()
  const list = useRef<HTMLUListElement>(null)
  const panel = useRef<HTMLElement>(null)
  const bubbleBox = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null)
  const [bubble, setBubble] = useState<{ id: string; top: number; right: number } | null>(null)
  const n = layers.length
  const nameOf = (l: Layer, i: number) => (l.name === '' ? fmt(t('layers.defaultName'), { n: i + 1 }) : l.name)
  const rows = layers.map((l, i) => ({ l, i })).reverse() // top first
  const open = bubble ? layers.findIndex((l) => l.id === bubble.id) : -1
  useEffect(() => {
    if (!bubble) return
    const on = (e: PointerEvent) => {
      const el = e.target as Element
      if (!bubbleBox.current?.contains(el) && !el.closest('.layer-pick')) setBubble(null)
    }
    document.addEventListener('pointerdown', on)
    return () => document.removeEventListener('pointerdown', on)
  }, [bubble])
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      if (bubble) setBubble(null)
      else onClose()
    }
  }
  const step = (e: KeyboardEvent, id: string, i: number) => {
    if (!e.altKey || readOnly || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
    e.preventDefault()
    const to = i + (e.key === 'ArrowUp' ? 1 : -1)
    if (to >= 0 && to < n) onMove(id, to)
  }
  // The row under the pointer, as a layer index (rows run top to bottom, layers bottom to top).
  const targetAt = (y: number): number => {
    const els = [...(list.current?.children ?? [])] as HTMLElement[]
    let at = els.findIndex((el) => y < el.getBoundingClientRect().bottom)
    if (at < 0) at = els.length - 1
    return n - 1 - Math.max(0, at)
  }
  const icon = (d: string) => (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={d} fill="currentColor" />
    </svg>
  )
  const bl = open >= 0 ? layers[open]! : null
  const blName = bl ? nameOf(bl, open) : ''
  return (
    <aside ref={panel} className="po-panel layer-panel" data-overlay="" aria-label={t('layers.title')} onKeyDown={onKey}>
      <ul ref={list} className="po-list layer-list" aria-label={t('layers.title')}>
        {rows.map(({ l, i }) => {
          const name = nameOf(l, i)
          const on = l.id === active
          return (
            <li key={l.id} className="layer-row" data-active={on || undefined} data-drop={drag && drag.to === i && drag.id !== l.id ? (drag.to > layers.findIndex((x) => x.id === drag.id) ? 'above' : 'below') : undefined}>
              <button
                type="button"
                className="layer-grip toolbar-action"
                aria-label={fmt(t('layers.drag'), { name })}
                title={t('layers.dragTip')}
                aria-disabled={readOnly || n < 2 || undefined}
                onKeyDown={(e) => step(e, l.id, i)}
                onPointerDown={(e) => {
                  if (readOnly || n < 2 || e.button !== 0) return
                  e.currentTarget.setPointerCapture(e.pointerId)
                  setDrag({ id: l.id, to: i })
                }}
                onPointerMove={(e) => drag?.id === l.id && setDrag({ id: l.id, to: targetAt(e.clientY) })}
                onPointerUp={() => {
                  if (drag?.id === l.id && drag.to !== i) onMove(l.id, drag.to)
                  setDrag(null)
                }}
                onPointerCancel={() => setDrag(null)}
              >
                {icon(ICON.grip)}
              </button>
              <div className="layer-cell">
                <button
                  type="button"
                  className="layer-pick"
                  aria-pressed={on}
                  aria-expanded={bubble?.id === l.id}
                  aria-label={fmt(t(on ? 'layers.activeRow' : 'layers.pick'), { name })}
                  onClick={(e) => {
                    onActive(l.id)
                    const r = e.currentTarget.getBoundingClientRect()
                    const right = window.innerWidth - (panel.current?.getBoundingClientRect().left ?? window.innerWidth) + 8
                    setBubble((b) => (b?.id === l.id ? null : { id: l.id, top: r.top + r.height / 2, right }))
                  }}
                >
                  <Thumb page={page} layer={l} />
                </button>
                <div className="layer-side">
                  <button type="button" className="layer-eye" aria-pressed={l.visible} aria-label={fmt(t(l.visible ? 'layers.hide' : 'layers.show'), { name })} title={fmt(t(l.visible ? 'layers.hide' : 'layers.show'), { name })} aria-disabled={readOnly || undefined} onClick={() => !readOnly && onVisible(l.id, !l.visible)}>
                    {icon(l.visible ? ICON.eye : ICON.eyeOff)}
                  </button>
                  <span className="layer-pct" title={fmt(t('layers.opacityValue'), { p: Math.round(l.opacity * 100) })}>
                    {Math.round(l.opacity * 100)}
                  </span>
                </div>
              </div>
            </li>
          )
        })}
      </ul>
      <div className="layer-foot">
        <button type="button" className="layer-add" aria-label={t('layers.add')} title={t('layers.add')} aria-disabled={readOnly || n >= MAX_LAYERS || undefined} onClick={() => !readOnly && n < MAX_LAYERS && onAdd()}>
          {icon(ICON.add)}
        </button>
      </div>
      {bl && bubble && (
        <div ref={bubbleBox} className="layer-bubble" role="group" aria-label={blName} style={{ top: Math.max(12, Math.min(bubble.top - 24, window.innerHeight - 300)), right: bubble.right }}>
          <input
            key={`${bl.id}:${bl.name}`}
            className="layer-name"
            aria-label={t('layers.name')}
            defaultValue={bl.name}
            placeholder={nameOf(bl, open)}
            readOnly={readOnly}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
            onBlur={(e) => {
              const v = cut(e.currentTarget.value)
              if (v !== bl.name) onRename(bl.id, v)
            }}
          />
          <select className="layer-blend" aria-label={fmt(t('layers.blend'), { name: blName })} value={(BLENDS as readonly string[]).includes(bl.blend) ? bl.blend : 'normal'} disabled={readOnly} onChange={(e) => onBlend(bl.id, e.target.value)}>
            {BLENDS.map((b) => (
              <option key={b} value={b}>
                {t(`layers.blend.${b}` as Key)}
              </option>
            ))}
          </select>
          <Opacity key={`${bl.id}:${bl.opacity}`} value={bl.opacity} label={fmt(t('layers.opacity'), { name: blName })} text={fmt(t('layers.opacityValue'), { p: Math.round(bl.opacity * 100) })} disabled={readOnly} onCommit={(v) => onOpacity(bl.id, v)} />
          <div className="layer-actions">
            <button type="button" className="toolbar-action" aria-label={t('layers.duplicate')} title={t('layers.duplicate')} aria-disabled={readOnly || n >= MAX_LAYERS || undefined} onClick={() => !readOnly && n < MAX_LAYERS && onDuplicate(bl.id)}>
              {icon(ICON.copy)}
            </button>
            <button type="button" className="toolbar-action" aria-label={t('layers.mergeDown')} title={t('layers.mergeDown')} aria-disabled={readOnly || open === 0 || undefined} onClick={() => !readOnly && open > 0 && (setBubble(null), onMergeDown(bl.id))}>
              {icon(ICON.merge)}
            </button>
            <button type="button" className="toolbar-action" aria-label={t('layers.delete')} title={t('layers.delete')} aria-disabled={readOnly || n < 2 || undefined} onClick={() => !readOnly && n > 1 && (setBubble(null), onDelete(bl.id))}>
              {icon(ICON.del)}
            </button>
          </div>
        </div>
      )}
    </aside>
  )
}

/** A 0..100 slider and a number field that send one value when the drag, key run or entry ends (one undo step; no preview while dragging, a known point). */
function Opacity({ value, label, text, disabled, onCommit }: { value: number; label: string; text: string; disabled: boolean; onCommit: (v: number) => void }) {
  const [v, setV] = useState(Math.round(value * 100))
  const dirty = useRef(false)
  const commit = () => {
    if (!dirty.current) return
    dirty.current = false
    onCommit(v / 100)
  }
  return (
    <div className="layer-opacity-edit">
      <input
        type="range"
        className="layer-opacity"
        min={0}
        max={100}
        step={1}
        value={v}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={text.replace(/\d+/, String(v))}
        onChange={(e) => {
          dirty.current = true
          setV(Number(e.target.value))
        }}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <input
        type="number"
        className="layer-opacity-num"
        min={0}
        max={100}
        step={1}
        value={v}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => {
          dirty.current = true
          setV(Math.min(100, Math.max(0, Math.round(Number(e.target.value)) || 0)))
        }}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
        onBlur={commit}
      />
    </div>
  )
}
