import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { privacyUrl } from '../src/ui/PrivacyPolicy'
import config from '../vite.config'

const ko = readFileSync('index.html', 'utf8')
const en = readFileSync('public/en/index.html', 'utf8')
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])

describe('landing pages', () => {
  test.each([
    ['ko', ko, ['/privacy/', '/terms/', '/app', '/en/']],
    ['en', en, ['/en/privacy/', '/en/terms/', '/app', '/']],
  ])('%s: links, intro, Play Store download, no script to load', (lang, html, links) => {
    expect(html).toContain(`<html lang="${lang}">`)
    expect(hrefs(html)).toEqual(expect.arrayContaining(links))
    expect(html).toContain('drive.file')
    expect(html).toContain('Google Drive')
    expect(hrefs(html)).toContain('https://play.google.com/store/apps/details?id=com.kkeujeok_ida.app')
    expect(html).not.toMatch(/<script[^>]+src=|accounts\.google\.com/)
  })

  test.each([
    ['', '#/market', '/app#/market'],
    ['?q=a', '#/all', '/app?q=a#/all'],
    ['', '#top', null],
    ['', '', null],
  ])('root hash redirect: "%s" "%s"', (search, hash, target) => {
    const replaced: string[] = []
    const script = /<script>([\s\S]*?)<\/script>/.exec(ko)![1]!
    new Function('location', script)({ search, hash, replace: (u: string) => replaced.push(u) })
    expect(replaced).toEqual(target ? [target] : [])
  })

  test('the build has both HTML entries', () => {
    expect(config.build?.rolldownOptions?.input).toEqual(['index.html', 'app.html'])
  })

  test('the app links to the policy page of its language', () => {
    expect([privacyUrl('ko'), privacyUrl('en')]).toEqual(['/privacy/', '/en/privacy/'])
  })

  test('/about redirects to the landing page of its language', () => {
    const { redirects } = JSON.parse(readFileSync('vercel.json', 'utf8'))
    for (const [from, to] of [['/about', '/'], ['/en/about', '/en/']]) {
      expect(redirects).toContainEqual({ source: from, destination: to })
      expect(redirects).toContainEqual({ source: `${from}/`, destination: to })
    }
  })
})
