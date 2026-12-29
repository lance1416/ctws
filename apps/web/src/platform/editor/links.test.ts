import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { describe, expect, it, vi } from 'vitest'
import { linkAt, openLinkAtCursor } from './links'

/** What the character after `‸` opens. */
function opened(text: string) {
  const at = text.indexOf('‸')
  const state = EditorState.create({
    doc: text.replace('‸', ''),
    extensions: [markdown({ base: markdownLanguage })],
  })
  // Read through, however slow the machine; the next state has the tree.
  ensureSyntaxTree(state, state.doc.length, 5000)
  return linkAt(state.update({}).state, at)?.address ?? null
}

describe('the link a character is in', () => {
  it('is `[words](address)` from its first mark to its last, and nothing beside it', () => {
    const page = 'https://example.com/page'
    expect(opened(`a ‸[words](${page}) b`)).toBe(page)
    expect(opened(`a [wo‸rds](${page}) b`)).toBe(page)
    expect(opened(`a [**wo‸rds**](${page}) b`)).toBe(page)
    expect(opened(`a [words](https://exa‸mple.com/page) b`)).toBe(page)
    expect(opened(`a [words](${page}‸) b`)).toBe(page)
    expect(opened(`a‸ [words](${page}) b`)).toBeNull()
    expect(opened(`a [words](${page})‸ b`)).toBeNull()
  })

  it('is an address on its own, with or without its <>, less the full stop after it', () => {
    expect(opened('see <https://exa‸mple.com/a> now')).toBe('https://example.com/a')
    expect(opened('see https://exa‸mple.com/a. Now')).toBe('https://example.com/a')
    expect(opened('see https://example.com/a‸. Now')).toBeNull()
    expect(opened('see ww‸w.example.com now')).toBe('http://www.example.com/')
    expect(opened('ask mi‸ra@example.com now')).toBe('mailto:mira@example.com')
    expect(opened('ask <mi‸ra@example.com> now')).toBe('mailto:mira@example.com')
  })

  it('reads an address as Markdown writes it', () => {
    expect(opened('[a‸](<https://example.com/a b>)')).toBe('https://example.com/a%20b')
    expect(opened('[a‸b](https://example.com/?a=1&amp;b=\\(2\\))')).toBe(
      'https://example.com/?a=1&b=(2)',
    )
    expect(opened('[a‸b](https://example.com/a_(b) "Its title")')).toBe('https://example.com/a_(b)')
  })

  it('is where `[words][name]` says in the text, the first of that name, or nowhere', () => {
    const page = 'https://example.com/page'
    const all = `\n\n[the  Plan]: <${page}>\n[the plan]: https://example.com/other`
    expect(opened(`a [wo‸rds][The plan] b${all}`)).toBe(page)
    expect(opened(`a [The ‸plan][] b${all}`)).toBe(page)
    expect(opened(`a [words][the ‸plan] b${all}`)).toBe(page)
    expect(opened(`a [wo‸rds][another] b${all}`)).toBeNull()
    expect(opened('a [wo‸rds][x] b\n\n[x]: javascript:alert(1)')).toBeNull()
  })

  it('is none in code', () => {
    expect(opened('`https://exa‸mple.com`')).toBeNull()
    expect(opened('`[a‸](https://example.com)`')).toBeNull()
    expect(opened('```\nhttps://exa‸mple.com\n```')).toBeNull()
    expect(opened('text\n\n    https://exa‸mple.com')).toBeNull()
  })

  it('is none where the address is not the web’s or a letter’s', () => {
    for (const address of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      '<java\tscript:alert(1)>',
      'javascript&#58;alert(1)',
      'data:text/html,hello',
      'vbscript:x',
      'file:///etc/passwd',
      'blob:https://example.com/a',
      'ctws://person/01a18f86-c7d2-7431-b071-f14f685fdd6f',
      '/settings',
      '//example.com',
      'example.com',
    ])
      expect(opened(`[a‸b](${address})`), address).toBeNull()
    expect(opened('<java‸script:alert(1)>')).toBeNull()
  })
})

describe('opening a link', () => {
  // No browser: what would be followed is only looked at, as a letter opens the machine's own mail.
  it('opens a page in a new tab, and a letter with none, which would stay blank', () => {
    const followed = (doc: string) => {
      const a = { href: '', target: '', rel: '', click: vi.fn() }
      vi.stubGlobal('document', { createElement: () => a })
      try {
        const state = EditorState.create({
          doc,
          selection: { anchor: 3 },
          extensions: [markdown({ base: markdownLanguage })],
        })
        ensureSyntaxTree(state, state.doc.length, 5000)
        openLinkAtCursor({ state } as EditorView)
      } finally {
        vi.unstubAllGlobals()
      }
      expect(a.click).toHaveBeenCalledOnce()
      return [a.href, a.target]
    }
    expect(followed('<https://example.com/a>')).toEqual(['https://example.com/a', '_blank'])
    expect(followed('<mailto:mira@example.com>')).toEqual(['mailto:mira@example.com', ''])
    expect(followed('mira@example.com')).toEqual(['mailto:mira@example.com', ''])
  })
})
