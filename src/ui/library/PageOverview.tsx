import { forwardRef, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyEvent, type MouseEvent as ReactMouseEvent, type RefObject } from 'react'
import { fmt, useI18n } from '../../i18n'
import { ConfirmDialog } from '../ConfirmDialog'
import { userAssets } from '../../storage/userAssets'
import { diaryPapers, receivedImages, useLibraryRecords, type DiaryPaperItem } from './received'
import { useArtShown } from './useArtShown'
import { PAPERS, effectivePaper, isCustomBackground, type Page } from '../../model/note'
import { dropIndex, stepIndex } from '../../model/pageMove'
import { pageOutOfBounds } from '../../model/pageBounds'
import { isPdfBackground } from '../../model/pdfRules'
import type { ImageHost } from '../../render/imageHost'
import type { El } from '../../model/select'
import { StrokePathCache, fitViewport, paintPage } from '../../render/pagePainter'

/** Story 6.3: the page overview panel. */
export type PanelSide = 'left' | 'right'
export const DEFAULT_PANEL_SIDE: PanelSide = 'right'
/** Below this window width the panel overlays the canvas instead of taking room from it. */
export const OVERLAY_BELOW_PX = 840
const BACKGROUNDS = ['plain', 'lined', 'grid', 'dot', 'grid-s', 'dot-s', 'cornell', 'cornell-lined', 'lined-wide'] as const
/** The next / previous enabled item of a menu, wrapping; Home and End jump. */
function menuKey(e: ReactKeyEvent, root: HTMLElement | null): boolean {
  const items = [...(root?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])') ?? [])]
  const at = items.indexOf(document.activeElement as HTMLElement)
  const to = e.key === 'ArrowDown' ? (at + 1) % items.length : e.key === 'ArrowUp' ? (at - 1 + items.length) % items.length : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : -1
  if (to < 0 || items.length === 0) return false
  items[to]!.focus()
  return true
}

/** The four backgrounds as radio items, the current one checked. */
function BackgroundItems({ pdf = false, value, onPick, paper, onPaper, onCustom }: { pdf?: boolean; value: string | null; onPick: (b: string) => void; paper?: string | null; onPaper?: (p: string) => void; onCustom?: (paper: string | DiaryPaperItem) => void }) {
  const { t } = useI18n()
  const mine = useSyncExternalStore(userAssets.subscribe, () => userAssets.list('paper'), () => userAssets.list('paper'))
  const records = useLibraryRecords()
  const received = receivedImages(records, 'paper', mine)
  const shown = useArtShown('paper')
  return (
    <>
      {!pdf && BACKGROUNDS.filter((b) => shown(b, value === b)).map((b) => (
        <button key={b} type="button" role="menuitemradio" aria-checked={value === b} className="editor-menu-item" onClick={() => onPick(b)}>
          {t(`library.background.${b}`)}
        </button>
      ))}
      {onPaper && PAPERS.map((p) => (
        <button key={p} type="button" role="menuitemradio" aria-checked={paper === p} className="editor-menu-item" onClick={() => onPaper(p)}>
          {t('page.paper')}: {t(`library.paper.${p}`)}
        </button>
      ))}
      {onCustom && mine.map((a, i) => shown(a.hash) && (
        <button key={a.hash} type="button" role="menuitem" className="editor-menu-item" onClick={() => onCustom(a.hash)}>
          {t('custom.paperNew')}: {fmt(t('custom.imageName'), { n: i + 1 })}
        </button>
      ))}
      {onCustom && received.filter((a) => shown(a.hash)).map((a) => (
        <button key={a.hash} type="button" role="menuitem" className="editor-menu-item" onClick={() => onCustom(a.hash)}>
          {t('custom.paperNew')}: {a.name}
        </button>
      ))}
      {onCustom && diaryPapers(records).map((d) => (
        <button key={`${d.productId}:${d.paper.page}`} type="button" role="menuitem" className="editor-menu-item" onClick={() => onCustom(d)}>
          {t('custom.paperNew')}: {fmt(t('market.diary.paperPage'), { name: d.name, n: d.paper.page + 1 })}
        </button>
      ))}
    </>
  )
}
/** A drag this close to the top or bottom of the list scrolls it (SCROLL_PX per dragover). */
const EDGE_PX = 40
const SCROLL_PX = 14

/** A thumbnail is drawn only while it is (nearly) in view; without IntersectionObserver every one is. */
export function useVisible(ref: RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(typeof IntersectionObserver !== 'function')
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver !== 'function') return
    const io = new IntersectionObserver((es) => setSeen(es.some((e) => e.isIntersecting)), { rootMargin: '200px' })
    io.observe(el)
    return () => io.disconnect()
  }, [ref])
  return seen
}

export function Thumb({ page, images }: { page: Page; images?: ImageHost | undefined }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const cache = new StrokePathCache()
    const draw = () => {
      try {
        const r = c.getBoundingClientRect()
        if (!(r.width > 0 && r.height > 0)) return
        const dpr = globalThis.devicePixelRatio > 0 ? globalThis.devicePixelRatio : 1
        c.width = Math.max(1, Math.round(r.width * dpr))
        c.height = Math.max(1, Math.round(r.height * dpr))
        const ctx = c.getContext('2d')
        if (!ctx) return
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        paintPage(ctx, page, fitViewport(r.width, r.height, page.width, page.height), cache, null, null, images)
      } catch {
        // an empty thumbnail
      }
    }
    draw()
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(draw) : null
    ro?.observe(c)
    // A PDF page is drawn once its bytes are here and rendered.
    const un = isPdfBackground(page.background) || isCustomBackground(page.background) ? images?.subscribe(draw) : undefined
    return () => (ro?.disconnect(), un?.(), cache.dispose())
  }, [page, images])
  return <canvas ref={ref} className="po-canvas" aria-hidden="true" />
}

type ItemProps = { images?: ImageHost | undefined; page: Page; index: number; total: number; current: boolean; picked: boolean; drop: 'before' | 'after' | null; conflict: boolean; focusable: boolean; readOnly: boolean; onGo: (e: ReactMouseEvent) => void; onDragStart: (e: ReactDragEvent) => void; onDragEnd: () => void; onDuplicate: () => void; onDelete: () => void; onBackground: (b: string) => void; onPaper: (p: string) => void; onCustom: (paper: string | DiaryPaperItem) => void; onOrientation: (o: 'portrait' | 'landscape') => void; onOutOfBounds: () => void }

function Item({ images, page, index, total, current, picked, drop, conflict, focusable, readOnly, onGo, onDragStart, onDragEnd, onDuplicate, onDelete, onBackground, onPaper, onCustom, onOrientation, onOutOfBounds }: ItemProps) {
  const { t } = useI18n()
  const box = useRef<HTMLDivElement>(null)
  const visible = useVisible(box)
  const pdf = isPdfBackground(page.background) // a PDF page keeps its background and orientation (spec pdf.md)
  // A diary's paper pages are added from here, so a PDF page (every page of a diary's note) opens it too.
  const papers = diaryPapers(useLibraryRecords()).length > 0
  const [open, setOpen] = useState(false)
  const [sub, setSub] = useState(false) // the background choices instead of the main items
  const menu = useRef<HTMLDivElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>('[aria-checked="true"], [role^="menuitem"]:not([aria-disabled="true"])')?.focus()
  }, [open, sub])
  // A press outside closes the menu.
  useEffect(() => {
    if (!open) return
    const on = (e: PointerEvent) => {
      const n = e.target as Node
      if (!menu.current?.contains(n) && !more.current?.contains(n)) setOpen(false)
    }
    document.addEventListener('pointerdown', on)
    return () => document.removeEventListener('pointerdown', on)
  }, [open])
  const pick = (f: () => void) => () => {
    setOpen(false)
    setSub(false)
    f()
  }
  const close = () => {
    setOpen(false)
    setSub(false)
    more.current?.focus()
  }
  const onMenuKey = (e: ReactKeyEvent) => {
    if (e.key === 'ArrowLeft' && sub) setSub(false)
    else if (e.key === 'ArrowRight' && !sub && document.activeElement?.getAttribute('aria-haspopup')) setSub(true)
    else if (e.key === 'Escape') close()
    else if (!menuKey(e, menu.current)) return
    e.preventDefault()
    e.stopPropagation()
  }
  const { width: w, height: h } = page
  const ratio = w > 0 && h > 0 ? Math.min(5, Math.max(0.2, w / h)) : 0.7
  const out = useMemo(() => pageOutOfBounds(w, h, page.elements as El[]).length, [w, h, page.elements])
  const outText = out > 0 ? fmt(t('page.outOfBoundsBadge'), { n: out }) : ''
  const badges = [...(conflict ? [t('page.conflictBadge')] : []), ...(out > 0 ? [outText] : [])]
  const portrait = w <= h
  const label = [
    fmt(t('editor.page'), { n: index + 1, total, orientation: t(w > h ? 'library.orientation.landscape' : 'library.orientation.portrait') }),
    ...(pdf ? [t('pdf.page')] : []),
    ...(current ? [t('page.current')] : []),
    ...(picked ? [t('page.picked')] : []),
    ...badges,
  ].join(', ')
  return (
    <div role="none" className="po-item" data-drop={drop ?? undefined} draggable={!readOnly} onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <div
        role="option"
        data-index={index}
        aria-selected={current}
        aria-label={label}
        tabIndex={focusable ? 0 : -1}
        data-picked={picked ? '' : undefined}
        className={current ? 'po-option is-current' : 'po-option'}
        onClick={onGo}
      >
        <div ref={box} className="po-thumb" style={{ aspectRatio: String(ratio) }} aria-hidden="true">
          {visible && <Thumb page={page} images={images} />}
          {conflict && (
            <span className="po-badges">
              {[t('page.conflictBadge')].map((b) => (
                <span key={b} className="po-badge">
                  <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M8 2l6.5 11.5h-13zM8 6.5v3.2M8 11v.1" stroke="currentColor" strokeWidth="1.5" fill="none" />
                  </svg>
                  {b}
                </span>
              ))}
            </span>
          )}
        </div>
        <span className="po-number" aria-hidden="true">
          {index + 1}
        </span>
      </div>
      {out > 0 && (
        <button type="button" className="po-badge po-badge-btn" tabIndex={focusable ? 0 : -1} aria-label={fmt(t('page.selectOutOfBounds'), { n: out })} onClick={onOutOfBounds}>
          <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 2l6.5 11.5h-13zM8 6.5v3.2M8 11v.1" stroke="currentColor" strokeWidth="1.5" fill="none" />
          </svg>
          {outText}
        </button>
      )}
      <button
        ref={more}
        type="button"
        className="po-more"
        aria-disabled={readOnly}
        aria-haspopup="menu"
        aria-expanded={open}
        tabIndex={-1}
        aria-label={t('page.menu')}
        title={readOnly ? t('editor.readOnlyTip') : undefined}
        onClick={() => {
          setSub(false)
          if (!readOnly) setOpen((o) => !o)
        }}
      >
        <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="3" cy="8" r="1.4" fill="currentColor" />
          <circle cx="8" cy="8" r="1.4" fill="currentColor" />
          <circle cx="13" cy="8" r="1.4" fill="currentColor" />
        </svg>
      </button>
      {open && (
        <div ref={menu} role="menu" aria-label={t('page.menu')} className="editor-menu po-menu" onKeyDown={onMenuKey}>
          {sub ? (
            <BackgroundItems pdf={pdf} value={typeof page.background === 'string' && BACKGROUNDS.includes(page.background as never) ? page.background : null} onPick={(b) => pick(() => onBackground(b))()} paper={effectivePaper(page.paper)} onPaper={pdf ? undefined : (p) => pick(() => onPaper(p))()} onCustom={(h) => pick(() => onCustom(h))()} />
          ) : (
            <>
              <button type="button" role="menuitem" className="editor-menu-item" onClick={pick(onDuplicate)}>
                {t('page.duplicate')}
              </button>
              <button type="button" role="menuitem" className="editor-menu-item" aria-disabled={total < 2} onClick={pick(() => total > 1 && onDelete())}>
                {t('page.delete')}
              </button>
              <button type="button" role="menuitem" className="editor-menu-item" aria-haspopup="menu" aria-disabled={pdf && !papers} onClick={() => (!pdf || papers) && setSub(true)}>
                {t('page.changeBackground')}
              </button>
              <button type="button" role="menuitem" className="editor-menu-item" aria-disabled={w === h || pdf} onClick={pick(() => w !== h && !pdf && onOrientation(portrait ? 'landscape' : 'portrait'))}>
                {t(portrait ? 'page.toLandscape' : 'page.toPortrait')}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

type Props = {
  images?: ImageHost | undefined
  id: string
  pages: readonly Page[]
  current: number
  conflicted: ReadonlySet<string>
  side: PanelSide
  overlay: boolean
  /** Another tab holds the note: pages can be viewed, not changed. */
  readOnly?: boolean
  onGo: (i: number) => void
  onClose: () => void
  onAdd?: () => void
  onDuplicate?: (pageIds: string[]) => void
  onDelete?: (pageIds: string[]) => void
  /** The pages (note order) go as one block to `index` of the pages that stay (movePages). */
  onMove?: (pageIds: string[], index: number) => void
  onBackground?: (pageIds: string[], background: string) => void
  onPaper?: (pageIds: string[], paper: string) => void
  /** A user paper was chosen: a new page with it goes after the page `afterPageId`. */
  onAddCustomPage?: (afterPageId: string, paper: string | DiaryPaperItem) => void
  onOrientation?: (pageId: string, orientation: 'portrait' | 'landscape') => void
  /** The elements outside the page are selected (the badge). */
  onSelectOutOfBounds?: (pageId: string) => void
}

export const PageOverview = forwardRef<HTMLElement, Props>(function PageOverview({ images, id, pages, current, conflicted, side, overlay, readOnly = false, onGo, onClose, onAdd, onDuplicate, onDelete, onMove, onBackground, onPaper, onAddCustomPage, onOrientation, onSelectOutOfBounds }, ref) {
  const { t } = useI18n()
  const list = useRef<HTMLDivElement>(null)
  // The current page stays in view as the canvas scrolls.
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${current}"]`)?.scrollIntoView?.({ block: 'nearest' })
  }, [current])
  const move = (to: number) => {
    const el = list.current?.querySelector<HTMLElement>(`[data-index="${Math.min(pages.length - 1, Math.max(0, to))}"]`)
    el?.focus()
    el?.scrollIntoView?.({ block: 'nearest' })
  }
  // Several pages picked (Ctrl/Shift+click, Shift+arrows, Ctrl+Space): UI state only, never in the note.
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const anchor = useRef(0)
  const order = pages.map((p) => p.id)
  const live = useMemo(() => new Set(order.filter((x) => picked.has(x))), [picked, order.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  const range = (a: number, b: number) => new Set(order.slice(Math.min(a, b), Math.max(a, b) + 1))
  const toggle = (i: number) => {
    const n = new Set(live)
    const x = order[i]!
    if (!n.delete(x)) n.add(x)
    anchor.current = i
    setPicked(n)
  }
  const block = (id: string) => (live.has(id) ? order.filter((x) => live.has(x)) : [id])
  const clickItem = (i: number, e: ReactMouseEvent) => {
    if (e.ctrlKey || e.metaKey) return toggle(i)
    if (e.shiftKey) return setPicked(range(anchor.current, i))
    anchor.current = i
    setPicked(new Set())
    onGo(i)
  }
  // Pages with something on them are asked about first; blank ones go at once.
  const [ask, setAsk] = useState<string[] | null>(null)
  const doDelete = (ids: string[], sure = false) => {
    if (readOnly || ids.length >= pages.length) return
    if (!sure && pages.some((p) => ids.includes(p.id) && p.elements.length > 0)) return setAsk(ids)
    const first = order.findIndex((x) => ids.includes(x))
    refocus.current = Math.min(first, pages.length - ids.length - 1)
    setPicked(new Set())
    onDelete?.(ids)
  }
  // Alt+Up / Alt+Down: the focused page (or the picked block) one step; the focus follows it.
  const step = (at: number, dir: -1 | 1) => {
    if (readOnly) return
    const ids = block(order[at]!)
    const to = stepIndex(order, new Set(ids), dir)
    if (to === null) return
    const rest = order.filter((x) => !ids.includes(x))
    refocus.current = [...rest.slice(0, to), ...ids, ...rest.slice(to)].indexOf(order[at]!)
    onMove?.(ids, to)
  }
  // [배경] in the header of a pick: the four choices for every picked page.
  const [bgMenu, setBgMenu] = useState(false)
  const bgRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (bgMenu) bgRef.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus()
  }, [bgMenu])
  useEffect(() => {
    if (live.size === 0) setBgMenu(false)
  }, [live.size])
  const onBgKey = (e: ReactKeyEvent) => {
    if (e.key === 'Escape') {
      setBgMenu(false)
      bgRef.current?.parentElement?.querySelector<HTMLElement>('[aria-haspopup]')?.focus()
    } else if (!menuKey(e, bgRef.current)) return
    e.preventDefault()
    e.stopPropagation()
  }
  // Dragging: the block is the picked pages when the dragged one is among them.
  const [drop, setDrop] = useState<number | null>(null)
  const drag = useRef<string[]>([])
  const onDragOver = (e: ReactDragEvent) => {
    if (!drag.current.length) return
    e.preventDefault()
    const box = list.current!
    const r = box.getBoundingClientRect()
    if (e.clientY < r.top + EDGE_PX) box.scrollTop -= SCROLL_PX
    else if (e.clientY > r.bottom - EDGE_PX) box.scrollTop += SCROLL_PX
    const items = [...box.querySelectorAll<HTMLElement>('.po-item')]
    const at = items.findIndex((el) => {
      const b = el.getBoundingClientRect()
      return e.clientY < b.top + b.height / 2
    })
    setDrop(at < 0 ? items.length : at)
  }
  const onDrop = (e: ReactDragEvent) => {
    e.preventDefault()
    const ids = drag.current
    if (ids.length && drop !== null && !readOnly) {
      refocus.current = null
      onMove?.(ids, dropIndex(order, new Set(ids), drop))
    }
    drag.current = []
    setDrop(null)
  }
  // After a delete the focus goes to the next thumbnail (the previous one when the last was deleted).
  const refocus = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (refocus.current === null) return
    const to = refocus.current
    refocus.current = null
    move(to)
  })
  const onKeyDown = (e: ReactKeyEvent) => {
    if (e.key === 'Escape') return live.size > 0 ? setPicked(new Set()) : onClose()
    const at = Number((e.target as HTMLElement).dataset.index)
    if (!Number.isFinite(at)) return
    if (e.key === 'Delete') {
      if (pages[at]) doDelete(block(pages[at]!.id))
      e.preventDefault()
      return
    }
    if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) step(at, e.key === 'ArrowDown' ? 1 : -1)
    else if (e.ctrlKey && e.key === ' ') toggle(at)
    else if (e.shiftKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      const to = Math.min(pages.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)))
      if (live.size === 0) anchor.current = at
      setPicked(range(anchor.current, to))
      move(to)
    } else if (e.key === 'ArrowDown') move(at + 1)
    else if (e.key === 'ArrowUp') move(at - 1)
    else if (e.key === 'Home') move(0)
    else if (e.key === 'End') move(pages.length - 1)
    else if (e.key === 'Enter' || e.key === ' ') onGo(at)
    else return
    e.preventDefault()
  }
  return (
    <aside ref={ref} id={id} className="po-panel" data-side={side} data-overlay={overlay ? '' : undefined} aria-label={t('page.overview')}>
      <div className="po-header">
        {live.size > 0 ? (
          <>
            <h2 className="po-title">{fmt(t('page.selectedCount'), { n: live.size })}</h2>
            <button type="button" className="toolbar-action" aria-label={t('page.clearSelection')} onClick={() => setPicked(new Set())}>
              <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.75" fill="none" />
              </svg>
            </button>
          </>
        ) : (
          <>
            <h2 className="po-title">{t('page.overview')}</h2>
            <button type="button" className={readOnly ? 'toolbar-action toolbar-action-disabled' : 'toolbar-action'} aria-disabled={readOnly} aria-label={t('page.add')} title={readOnly ? t('editor.readOnlyTip') : undefined} onClick={() => !readOnly && onAdd?.()}>
              <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M3 8h10M8 3v10" stroke="currentColor" strokeWidth="1.75" fill="none" />
              </svg>
            </button>
            <button type="button" className="toolbar-action" aria-label={t('dialog.close')} onClick={onClose}>
              <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.75" fill="none" />
              </svg>
            </button>
          </>
        )}
      </div>
      {live.size > 0 && (
        <div className="po-actions" role="toolbar" aria-label={t('page.selectedActions')}>
          <button type="button" className="po-action" aria-disabled={readOnly} onClick={() => !readOnly && onDuplicate?.(order.filter((x) => live.has(x)))}>
            {t('page.duplicate')}
          </button>
          <button type="button" className="po-action" aria-disabled={readOnly || live.size >= pages.length} onClick={() => doDelete(order.filter((x) => live.has(x)))}>
            {t('page.delete')}
          </button>
          <button type="button" className="po-action" aria-disabled={readOnly} aria-haspopup="menu" aria-expanded={bgMenu} onClick={() => !readOnly && setBgMenu((o) => !o)}>
            {t('page.background')}
          </button>
          {bgMenu && (
            <div ref={bgRef} role="menu" aria-label={t('page.background')} className="editor-menu po-bg-menu" onKeyDown={onBgKey}>
              <BackgroundItems
                value={null}
                onPick={(b) => {
                  setBgMenu(false)
                  onBackground?.(order.filter((x) => live.has(x)), b)
                }}
                paper={null}
                onPaper={(p) => {
                  setBgMenu(false)
                  onPaper?.(order.filter((x) => live.has(x)), p)
                }}
                onCustom={(h) => {
                  setBgMenu(false)
                  const picked = order.filter((x) => live.has(x))
                  onAddCustomPage?.(picked[picked.length - 1]!, h)
                }}
              />
            </div>
          )}
        </div>
      )}
      <div ref={list} role="listbox" aria-label={t('page.overview')} aria-orientation="vertical" className="po-list" onKeyDown={onKeyDown} onDragOver={onDragOver} onDrop={onDrop}>
        {pages.map((p, i) => (
          <Item key={p.id} images={images} page={p} index={i} total={pages.length} current={i === current} picked={live.has(p.id)} drop={drop === i ? 'before' : drop === pages.length && i === pages.length - 1 ? 'after' : null} conflict={conflicted.has(p.id)} focusable={i === current} readOnly={readOnly} onGo={(e) => clickItem(i, e)} onDragStart={(e) => { drag.current = block(p.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', p.id) }} onDragEnd={() => { drag.current = []; setDrop(null) }} onDuplicate={() => onDuplicate?.([p.id])} onDelete={() => doDelete([p.id])} onBackground={(b) => onBackground?.([p.id], b)} onPaper={(x) => onPaper?.([p.id], x)} onCustom={(h) => onAddCustomPage?.(p.id, h)} onOrientation={(o) => onOrientation?.(p.id, o)} onOutOfBounds={() => onSelectOutOfBounds?.(p.id)} />
        ))}
      </div>
      {ask && (
        <ConfirmDialog
          body={t('page.deleteContentConfirm')}
          confirmLabel={t('page.delete')}
          cancelLabel={t('dialog.cancel')}
          destructive
          onCancel={() => setAsk(null)}
          onConfirm={() => {
            const ids = ask
            setAsk(null)
            doDelete(ids, true)
          }}
        />
      )}
    </aside>
  )
})
