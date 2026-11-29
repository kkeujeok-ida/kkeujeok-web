// A product's download and like counts as icons with numbers; the words are the accessible names.
import { fmt, useI18n } from '../i18n'

const DOWNLOAD = 'M8 2.5v7.5M5 7l3 3 3-3M3 13.5h10'
const HEART = 'M8 13.5C4 10.8 2 8.6 2 6.2A3 3 0 0 1 8 4.6a3 3 0 0 1 6 1.6c0 2.4-2 4.6-6 7.3z'

export function Counts({ downloads, likes }: { downloads: number; likes: number }) {
  const { t } = useI18n()
  const one = (d: string, key: 'market.mine.downloads' | 'market.mine.likes', n: number) => (
    <span className="market-count" role="img" aria-label={fmt(t(key), { n })} title={fmt(t(key), { n })}>
      <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
        <path d={d} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" fill="none" />
      </svg>
      {n}
    </span>
  )
  return (
    <span className="market-count-row">
      {one(DOWNLOAD, 'market.mine.downloads', downloads)}
      {one(HEART, 'market.mine.likes', likes)}
    </span>
  )
}
