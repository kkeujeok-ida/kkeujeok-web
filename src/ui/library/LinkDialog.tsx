import { useRef, useState } from 'react'
import { fmt, useI18n } from '../../i18n'
import { type LinkTo, linkUrl } from '../../model/link'
import type { Page } from '../../model/note'
import type { ImageHost } from '../../render/imageHost'
import { Thumb, useVisible } from './PageOverview'

function PageChoice({ page, index, on, here, images, onPick }: { page: Page; index: number; on: boolean; here: boolean; images: ImageHost | undefined; onPick: () => void }) {
  const { t } = useI18n()
  const ref = useRef<HTMLButtonElement>(null)
  const visible = useVisible(ref)
  return (
    <button ref={ref} type="button" className="link-page" aria-pressed={on} aria-current={here ? 'page' : undefined} aria-label={fmt(t('link.page'), { n: index + 1 })} onClick={onPick}>
      <span className="po-thumb" style={{ aspectRatio: String(page.width / page.height) }}>
        {visible && <Thumb page={page} images={images} />}
      </span>
      <span aria-hidden="true">{index + 1}</span>
    </button>
  )
}

/** Where the selection links to (spec link.md): an address, or a page of the note (none on a canvas). */
export function LinkDialog({ link, pages, current, images, onSet, onClose }: { link: LinkTo | undefined; pages: readonly Page[]; current: number; images: ImageHost | undefined; onSet: (to: LinkTo | null) => void; onClose: () => void }) {
  const { t } = useI18n()
  const [text, setText] = useState(link && 'url' in link ? link.url : '')
  const [bad, setBad] = useState(false)
  const submit = () => {
    const url = linkUrl(text)
    if (url === null) setBad(true)
    else onSet({ url })
  }
  return (
    <div
      className="dialog-scrim"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }}
    >
      <form className="dialog" role="dialog" aria-modal="true" aria-label={t('link.edit')} noValidate onSubmit={(e) => (e.preventDefault(), submit())}>
        <h2 className="dialog-title">{t('link.edit')}</h2>
        <label className="field">
          <span>{t('link.address')}</span>
          <input autoFocus type="url" className="field-input" value={text} placeholder="https://" autoComplete="off" aria-invalid={bad} onChange={(e) => (setText(e.target.value), setBad(false))} />
        </label>
        <div aria-live="polite" className="dialog-error">
          {bad && t('link.addressInvalid')}
        </div>
        {pages.length > 0 && (
          <div role="group" aria-label={t('link.toPage')}>
            <span>{t('link.toPage')}</span>
            <div className="link-pages">
              {pages.map((p, i) => (
                <PageChoice key={p.id} page={p} index={i} on={!!link && 'page' in link && link.page === p.id} here={i === current} images={images} onPick={() => onSet({ page: p.id })} />
              ))}
            </div>
          </div>
        )}
        <div className="dialog-actions">
          {link && (
            <button type="button" className="btn" onClick={() => onSet(null)}>
              {t('link.remove')}
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            {t('dialog.cancel')}
          </button>
          <button type="submit" className="btn btn-primary">
            {t('link.setAddress')}
          </button>
        </div>
      </form>
    </div>
  )
}
