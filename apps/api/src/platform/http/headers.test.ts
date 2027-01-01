import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { pagePolicy } from './headers'

const scripts = (shell: string) => /script-src ([^;]*)/.exec(pagePolicy(shell))![1]!.split(' ')
const hash = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`

describe('the scripts a page may run', () => {
  it('are its own files alone when it has none written in it', () => {
    expect(scripts('<script type="module" crossorigin src="/assets/app.js"></script>')).toEqual([
      "'self'",
    ])
  })

  it('are each one written in it, exactly as it stands there', () => {
    const [one, two] = ['\n  first()\n', 'second()']
    expect(
      scripts(
        `<head><script>${one}</script><script src="/a.js"></script>\n<script type="module">${two}</script></head>`,
      ),
    ).toEqual(["'self'", hash(one), hash(two)])
  })

  it('never any script just because it is in the page, nor one made from text', () => {
    expect(scripts('<script>a()</script>').join(' ')).not.toMatch(/unsafe|\*|data:|blob:/)
  })
})
