import { describe, expect, it } from 'vitest'
import { browserOf } from './browser'

const WEBKIT = 'AppleWebKit/605.1.15 (KHTML, like Gecko)'
const BLINK = 'AppleWebKit/537.36 (KHTML, like Gecko)'

describe('browserOf', () => {
  it.each([
    [
      'Safari on iPhone',
      `Mozilla/5.0 (iPhone; CPU iPhone OS 19_2 like Mac OS X) ${WEBKIT} Version/19.2 Mobile/15E148 Safari/604.1`,
    ],
    [
      'Chrome on iPhone',
      `Mozilla/5.0 (iPhone; CPU iPhone OS 19_2 like Mac OS X) ${WEBKIT} CriOS/143.0.0.0 Mobile/15E148 Safari/604.1`,
    ],
    ['iPhone', `Mozilla/5.0 (iPhone; CPU iPhone OS 19_2 like Mac OS X) ${WEBKIT} Mobile/15E148`],
    [
      'Safari on Mac',
      `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${WEBKIT} Version/19.2 Safari/605.1.15`,
    ],
    [
      'Chrome on Mac',
      `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${BLINK} Chrome/143.0.0.0 Safari/537.36`,
    ],
    [
      'Chrome on Linux',
      `Mozilla/5.0 (X11; Linux x86_64) ${BLINK} HeadlessChrome/143.0.0.0 Safari/537.36`,
    ],
    [
      'Edge on Windows',
      `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${BLINK} Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`,
    ],
    [
      'Firefox on Windows',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0',
    ],
    [
      'Chrome on Android',
      `Mozilla/5.0 (Linux; Android 10; K) ${BLINK} Chrome/143.0.0.0 Mobile Safari/537.36`,
    ],
    [
      'Samsung Internet on Android',
      `Mozilla/5.0 (Linux; Android 10; K) ${BLINK} SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36`,
    ],
  ])('says %s', (browser, header) => {
    expect(browserOf(header)).toBe(browser)
  })

  it('says nothing of one that it does not know, or that does not say', () => {
    for (const header of [undefined, '', 'curl/8.7.1', 'my secret phrase <b>'])
      expect(browserOf(header)).toBeNull()
  })

  it('reads no more than the start of a very long one', () => {
    expect(browserOf(`${'x'.repeat(15_000)} Firefox/146.0`)).toBeNull()
    expect(browserOf(`Firefox/146.0 (Windows) ${'Version/'.repeat(2_000)}`)).toBe(
      'Firefox on Windows',
    )
  })
})
