import { renderToStaticMarkup } from 'react-dom/server'
import rehypeSanitize from 'rehype-sanitize'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MentionContext } from './mention'
import NoteMarkdown from './NoteMarkdown'
import { rehypeOutsidePictures } from './outsidePictures'
import { noteSchema } from './schema'
import { OutsidePicturesOffered } from './ShowPictures'

/**
 * Two defences, tested separately because the first masks the second: the component never turns
 * source HTML into elements, and the schema alone strips a tree that already contains them.
 */

const render = (source: string) => renderToStaticMarkup(<NoteMarkdown source={source} />)

describe("a note's own Markdown", () => {
  it('renders GFM: a table, a task list and strikethrough', () => {
    const html = render(
      [
        '| 项 | 值 |',
        '| --- | --- |',
        '| a | 1 |',
        '',
        '- [x] 做完了',
        '- [ ] 还没有',
        '',
        '~~删掉~~',
      ].join('\n'),
    )
    expect(html).toContain('<table>')
    expect(html).toContain('<th>项</th>')
    expect(html).toContain('<del>删掉</del>')
    // GFM's checkbox becomes a labelled mark: reading mode holds no controls.
    expect(html).not.toContain('<input')
    expect(html).toContain('aria-label="Checked"')
    expect(html).toContain('aria-label="Empty"')
  })

  it('renders a fenced code block with its language class', () => {
    const html = render('```js\nconst a = 1\n```')
    expect(html).toContain('<pre>')
    expect(html).toContain('class="language-js"')
  })

  it.each(['mermaid', 'Mermaid'])('draws a %s fence as a diagram, not as code', (lang) => {
    const html = render('```' + lang + '\ngraph TD; A-->B;\n```')
    expect(html).toContain('aria-busy')
    expect(html).not.toContain('<pre>')
  })

  it('leaves maths for KaTeX to pick up, tagged the way rehype-katex looks for it', () => {
    // KaTeX is not loaded in a static render; this pins the class `rehype-katex` keys on.
    const html = render('面积是 $\\pi r^2$ 。')
    expect(html).toContain('language-math')
  })

  it('keeps the line break of a pasted signature', () => {
    const html = render('Thanks for the call.\n\nBest regards\nMira')
    expect(html).toContain('<p>Thanks for the call.</p>')
    expect(html).toMatch(/<p>Best regards<br\/>\s*Mira<\/p>/)
  })

  it('leaves the lines of a code block as they are', () => {
    expect(render('```\na\nb\n```')).not.toContain('<br')
  })

  it.each(['<br>', '<br/>', '<BR />'])('breaks the line at %s', (tag) => {
    expect(render(`Best regards${tag}Mira`)).toMatch(/Best regards<br\/>\s*Mira/)
    // Its own line end adds no second break.
    expect(render(`Best regards${tag}\nMira`).match(/<br/g)).toHaveLength(1)
  })

  it('breaks a line inside a table cell', () => {
    expect(render('| a |\n| --- |\n| one<br>two |')).toMatch(/<td>one<br\/>\s*two<\/td>/)
  })

  it.each(['', 'Before\n\n', '> '])(
    'shows the text under a <br> on a line of its own: %j',
    (before) => {
      const under = before === '> ' ? '\n> ' : '\n'
      const html = render(`${before}<br>${under}First **bold**${under}<br/>${under}Last\n\nAfter`)
      expect(html).toContain('First <strong>bold</strong>')
      expect(html).toContain('Last')
      expect(html).toMatch(/<p>After<\/p>/)
      expect(html).toMatch(/<br\/>\s*<p>First/)
    },
  )

  it.each([
    '<br class="x">',
    '<br onclick="alert(1)">',
    '<br title="a > b" />',
    "<BR clear='all'/>",
    '<br data-x>',
  ])('shows the text under %s on a line of its own, and nothing of the tag', (tag) => {
    const html = render(`Before\n\n${tag}\nUnder **it**\n\nAfter`)
    expect(html).toContain('<p>Under <strong>it</strong></p>')
    expect(html).toContain('<p>After</p>')
    expect(html).not.toMatch(/onclick|class="x"|title=|clear|data-x|a &gt; b/i)
  })

  it('reads the text under a <br> as any other: a list, and no HTML let through', () => {
    const html = render('<br>\n- one\n- two\n\n<br>\n<br>\nhi <b onclick="x()">there</b>')
    expect(html).toContain('<li>one</li>')
    expect(html).toContain('hi there')
    const bad = render(
      '<br>\n<script>alert(1)</script>\n\n<br>\n<img src=x onerror="alert(1)">\n\n<br>\n[x](javascript:alert(1))',
    )
    expect(bad).not.toMatch(/<script|<img|onerror|javascript:/)
  })

  it('reads what is under many a <br> once, not once for each of them', () => {
    const html = render(`${'<br>\n'.repeat(5000)}**Mira**`)
    expect(html.match(/<br\/>/g)).toHaveLength(5000)
    expect(html).toContain('<strong>Mira</strong>')
    // With a heading between, each is read again: to a limit, and the rest is there as words.
    const long = render('<br>\n# One\n'.repeat(3000) + 'Mira')
    expect(long).toContain('One</h1>')
    expect(long).toContain('Mira')
  })

  it('shows a note that is too deep to draw as it is written', () => {
    const html = render(`${'>'.repeat(4000)}<b>x`)
    expect(html).toContain(`${'&gt;'.repeat(4000)}&lt;b&gt;x`)
  })

  it('lets no attribute in with a br', () => {
    const html = render('a<br onclick="alert(1)">b')
    expect(html).not.toContain('onclick')
    expect(html).not.toContain('<br')
  })

  // Raw HTML is dropped, not escaped: only the text between the tags remains, as prose.
  it('drops a script tag in the source, tag and all', () => {
    const html = render('看这个 <script>alert(1)</script> 结束')
    expect(html).not.toContain('script')
    expect(html).toContain('看这个 alert(1) 结束')
  })

  it('drops an img and its onerror handler', () => {
    const html = render('<img src=x onerror="alert(1)">')
    expect(html).not.toContain('<img')
    expect(html.toLowerCase()).not.toContain('onerror')
  })

  it('drops an iframe', () => {
    const html = render('<iframe src="https://example.invalid/"></iframe>')
    expect(html).not.toContain('iframe')
  })

  it('drops an HTML element but keeps the words inside it', () => {
    const html = render('这是 <b onmouseover="alert(1)">粗体</b> 字')
    expect(html).not.toContain('<b')
    expect(html.toLowerCase()).not.toContain('onmouseover')
    expect(html).toContain('粗体')
  })

  it('drops a javascript: href from a Markdown link', () => {
    const html = render('[点我](javascript:alert(1))')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('点我')
  })

  it('keeps an ordinary http link, and opens it away from the app', () => {
    const html = render('[文档](https://example.com/a)')
    expect(html).toContain('href="https://example.com/a"')
    expect(html).toContain('rel="noreferrer noopener"')
  })

  it('opens the web, a letter, a page of the app and a place in the note, and nothing else', () => {
    for (const address of [
      'https://example.com/a',
      'http://example.com',
      'mailto:mira@example.com',
      '/notes/0199f1a2-0000-7000-8000-000000000001',
      '#there',
    ])
      expect(render(`[words](${address})`), address).toContain(`href="${address}"`)
    for (const address of [
      'javascript:alert(1)',
      'data:text/html,hi',
      'irc://example.com/a',
      'xmpp:mira@example.com',
      'tel:123',
      '//example.com',
      'example.com',
    ]) {
      const html = render(`[words](${address})`)
      expect(html, address).not.toContain('<a')
      expect(html, address).toContain('words')
    }
  })

  it('opens an address whose scheme is in capitals, and no other scheme for it', () => {
    for (const [typed, opened] of [
      ['[words](HTTPS://Example.com/A)', 'https://Example.com/A'],
      ['<HTTP://example.com/a>', 'http://example.com/a'],
      ['[words](MailTo:mira@example.com)', 'mailto:mira@example.com'],
    ] as const)
      expect(render(typed), typed).toContain(`href="${opened}"`)
    for (const address of ['JAVASCRIPT:alert(1)', 'Data:text/html,hi', 'CTWS://person/1'])
      expect(render(`[words](${address})`), address).not.toContain('<a')
  })

  it('opens a letter with no tab for it, and a page in one', () => {
    expect(render('ask mira@example.com')).not.toContain('_blank')
    expect(render('see www.example.com')).toContain('target="_blank"')
  })

  it('calls a link with no words by its address', () => {
    const named = (source: string) => /<a [^>]*aria-label="([^"]*)"/.exec(render(source))?.[1]
    expect(named('see [](https://example.com/a)')).toBe('https://example.com/a')
    expect(named('see [ ](/notes/1)')).toBe('/notes/1')
    expect(named('[![](https://example.com/p.png)](https://example.com/a)')).toBe(
      'https://example.com/a',
    )
    expect(named('[![A plan](https://example.com/p.png)](https://example.com/a)')).toBeUndefined()
    expect(named('see [**the** plan](https://example.com/a)')).toBeUndefined()
  })

  it('draws a picture from outside as a link to it, by its words or else its address', () => {
    const picture = 'https://example.com/p.png'
    for (const [source, words] of [
      [`![A plan](${picture})`, 'A plan'],
      [`![](${picture}?w=2)`, 'example.com/p.png'],
      [`![A plan][p]\n\n[p]: ${picture}`, 'A plan'],
    ] as const) {
      const html = render(source)
      expect(html, source).not.toContain('<img')
      expect(html, source).toMatch(
        new RegExp(`<a href="${picture}[^"]*" target="_blank"[^>]*><svg[^]*?</svg>${words}<`),
      )
    }
  })

  describe('where the server fetches pictures from outside', () => {
    const offered = (source: string) =>
      renderToStaticMarkup(
        <OutsidePicturesOffered value={true}>
          <NoteMarkdown source={source} />
        </OutsidePicturesOffered>,
      )
    const button = (source: string) =>
      /^<div[^>]*><div[^>]*><button[^>]*aria-expanded="false"[^]*?<\/svg>([^<]*)<span[^>]*>(\d+)</
        .exec(offered(source))
        ?.slice(1)
    const picture = (n: number) => `![Plan ${n}](https://example.com/${n}.png)`

    it('has one button over the text, with how many it shows', () => {
      expect(button(`Hi,\n\n${picture(1)}\n\n- ${picture(2)}`)).toEqual(['Show pictures', '2'])
      expect(offered(picture(1))).not.toContain('<img')
      expect(render(picture(1))).not.toContain('<button')
    })

    it('has none where no picture from outside would open', () => {
      vi.stubGlobal('location', { origin: 'https://ctws.example' })
      for (const source of [
        'words and [a link](https://example.com/a)',
        '![Own](/api/v1/files/1)',
        '![Lost](p.png)',
        `[${picture(1)}](https://example.com/a)`,
      ])
        expect(offered(source), source).not.toContain('<button')
      vi.unstubAllGlobals()
    })

    it('counts the thirty it shows, and the others are links as well', () => {
      const html = offered(Array.from({ length: 33 }, (_, n) => picture(n)).join('\n\n'))
      expect(html).toContain('>30</span>')
      expect(html.match(/<a /g)).toHaveLength(33)
    })
  })

  it('draws a picture whose address would not open as its words', () => {
    for (const address of [
      'javascript:alert(1)',
      'data:image/png;base64,AA',
      'file:///etc/passwd',
      '//example.com/p.png',
      'p.png',
      '#there',
    ]) {
      const html = render(`see ![A plan](${address}) now`)
      expect(html, address).not.toMatch(/<img|<a/)
      expect(html, address).toContain('see A plan now')
    }
  })

  it('says the address of a picture with no words that would not open', () => {
    for (const address of ['//example.com/p.png', 'p.png', '#there']) {
      const html = render(`see ![ ](${address}) now`)
      expect(html, address).not.toMatch(/<img|<a/)
      expect(html, address).toContain(`see ${address} now`)
    }
    // In a link, which is called by its own address, it adds nothing.
    expect(render('[a ![](p.png) b](https://example.com/a)')).not.toContain('p.png')
  })

  it('asks CTWS for no picture that only looks like its own', () => {
    vi.stubGlobal('location', { origin: 'https://ctws.example' })
    for (const address of [
      'https://ctws.example@evil.example/p.png',
      'https://ctws.example.evil.example/p.png',
      'https://ctws.example:8443/p.png',
      'http://ctws.example/p.png',
      'HTTPS://EVIL.example/p.png',
    ]) {
      const html = render(`![A plan](${address})`)
      expect(html, address).not.toContain('<img')
      expect(html, address).toContain('>A plan<')
      expect(html, address).toContain('<a href="http')
    }
    // The browser reads a backslash as a slash, so this is another server's; it is never a link.
    const tree = {
      type: 'root',
      children: [
        { type: 'element', tagName: 'img', properties: { src: '/\\evil.example/p.png', alt: 'A' } },
      ],
    }
    rehypeOutsidePictures()(tree)
    expect(tree.children).toEqual([{ type: 'text', value: 'A' }])
    // Its own, in capitals, is its own.
    expect(render('![A plan](HTTPS://CTWS.example/p.png)')).toContain('<img')
    vi.unstubAllGlobals()
  })

  it('keeps a picture of CTWS itself a picture', () => {
    vi.stubGlobal('location', { origin: 'https://ctws.example' })
    for (const address of ['/api/v1/files/1', 'https://ctws.example/api/v1/files/1'])
      expect(render(`![A plan](${address})`)).toContain(`<img src="${address}" alt="A plan"/>`)
    vi.unstubAllGlobals()
  })

  it('leaves a link around a picture from outside one link, to its own address', () => {
    const html = render('[see ![the **plan**](https://example.com/p.png)](https://example.com/a)')
    expect(html.match(/<a /g)).toHaveLength(1)
    expect(html).toContain('href="https://example.com/a"')
    expect(html).toContain('see the plan')
    expect(html).not.toContain('p.png')
  })

  it('keeps an address on its own, and a footnote and the way back from it', () => {
    expect(render('see www.example.com')).toContain('href="http://www.example.com"')
    expect(render('ask mira@example.com')).toContain('href="mailto:mira@example.com"')
    const html = render('A claim.[^1]\n\n[^1]: Its source.')
    expect(html).toMatch(/href="#[^"]*fn-1"/)
    expect(html).toMatch(/href="#[^"]*fnref-1"/)
  })

  // A mention is the reader's to draw, and never a link that leaves.
  const MIRA = '0199f1a2-0000-7000-8000-000000000001'
  const mention = `Ask [@Mira Chen](ctws://person/${MIRA}) which questions came up.`

  it('draws a mention as the reader draws it, with the thing it names', () => {
    const html = renderToStaticMarkup(
      <MentionContext.Provider value={(m) => <b data-chip={`${m.type}:${m.id}`}>{m.words}</b>}>
        <NoteMarkdown source={mention} />
      </MentionContext.Provider>,
    )
    expect(html).toContain(`<b data-chip="person:${MIRA}">@Mira Chen</b>`)
    expect(html).not.toContain('<a')
  })

  it('tells the tag at the end of a line the words it stands after, and no other', () => {
    const task = `[@Ask Sam](ctws://task/${MIRA})`
    const html = renderToStaticMarkup(
      <MentionContext.Provider value={(m) => <b>{m.line ?? 'none'}</b>}>
        <NoteMarkdown source={`Plan\n\n- [ ] Ask **Sam** ${task}\n- ${task} today`} />
      </MentionContext.Provider>,
    )
    expect(html).toContain('<b>Ask Sam</b>')
    expect(html).toContain('<b>none</b>')
  })

  it('leaves a mention as its words where nothing draws it, with no address to follow', () => {
    const html = render(mention)
    expect(html).toContain('@Mira Chen')
    expect(html).not.toContain('ctws://')
    expect(html).not.toContain('<a')
  })
})

describe('a link to a page of the app, written by hand', () => {
  const TEAM = '/t/0190a7c2-6f00-7000-8000-00000000000a'
  const opens = async (pathname: string, address: string) => {
    vi.resetModules()
    vi.stubGlobal('window', { location: { pathname } })
    const { default: Note } = await import('./NoteMarkdown')
    const html = renderToStaticMarkup(<Note source={`[there](${address})`} />)
    return /href="([^"]*)"/.exec(html)?.[1]
  }
  afterEach(() => vi.unstubAllGlobals())

  it('opens it in the workspace of the note', async () => {
    expect(await opens('/notes', '/tasks/a?x=1')).toBe('/tasks/a?x=1')
    expect(await opens(`${TEAM}/notes`, '/tasks/a?x=1')).toBe(`${TEAM}/tasks/a?x=1`)
  })

  it('leaves one that says its workspace, or is no page of it, as it is', async () => {
    for (const address of [`${TEAM}/tasks/a`, '/api/v1/files/a', '#top', 'https://example.com/a'])
      expect(await opens(`${TEAM}/notes`, address)).toBe(address)
    // An address of another site that leaves out its scheme opens nothing, here as anywhere.
    expect(await opens(`${TEAM}/notes`, '//example.com/a')).toBeUndefined()
  })
})

/** Every tag name, attribute name and href in a hast tree. */
function shape(tree: unknown): { tags: string[]; attrs: string[]; hrefs: string[] } {
  const tags: string[] = []
  const attrs: string[] = []
  const hrefs: string[] = []
  const walk = (node: Record<string, unknown>) => {
    if (node.type === 'element') {
      tags.push(String(node.tagName))
      const props = (node.properties ?? {}) as Record<string, unknown>
      for (const [key, value] of Object.entries(props)) {
        attrs.push(key)
        if (key.toLowerCase() === 'href') hrefs.push(String(value))
      }
    }
    for (const child of (node.children ?? []) as Record<string, unknown>[]) walk(child)
  }
  walk(tree as Record<string, unknown>)
  return { tags, attrs, hrefs }
}

const el = (tagName: string, properties: Record<string, unknown> = {}) => ({
  type: 'element',
  tagName,
  properties,
  children: [{ type: 'text', value: 'x' }],
})

/** The schema's own transformer, applied to a tree that already contains the attack. */
function sanitize(children: unknown[]): unknown {
  const transform = rehypeSanitize(noteSchema) as (tree: unknown) => unknown
  return transform({ type: 'root', children })
}

describe('the sanitiser itself', () => {
  it('strips a script element and its text', () => {
    const out = sanitize([
      {
        type: 'element',
        tagName: 'script',
        properties: {},
        children: [{ type: 'text', value: 'alert(1)' }],
      },
    ])
    expect(shape(out).tags).not.toContain('script')
    expect(JSON.stringify(out)).not.toContain('alert(1)')
  })

  it('drops an onerror handler however it is spelled, and the img with it', () => {
    const out = sanitize([
      el('img', { src: 'x', onerror: 'alert(1)', onError: 'alert(1)' }),
      el('div', { onClick: 'alert(1)' }),
    ])
    const { attrs } = shape(out)
    expect(attrs.filter((a) => a.toLowerCase().startsWith('on'))).toEqual([])
  })

  it('drops a javascript: href and keeps an http one', () => {
    const out = sanitize([
      el('a', { href: 'javascript:alert(1)' }),
      el('a', { href: 'https://ok.example/' }),
    ])
    expect(shape(out).hrefs).toEqual(['https://ok.example/'])
  })

  it('removes an iframe, an object and an embed', () => {
    const out = sanitize([
      el('iframe', { src: 'https://evil.invalid/' }),
      el('object'),
      el('embed'),
    ])
    const { tags } = shape(out)
    for (const tag of ['iframe', 'object', 'embed']) expect(tags).not.toContain(tag)
  })

  it('removes a style element together with its CSS', () => {
    const out = sanitize([
      {
        type: 'element',
        tagName: 'style',
        properties: {},
        children: [{ type: 'text', value: 'body{display:none}' }],
      },
    ])
    expect(shape(out).tags).not.toContain('style')
    expect(JSON.stringify(out)).not.toContain('display:none')
  })

  it("keeps a fence's language class and drops every other class", () => {
    const out = sanitize([
      el('code', { className: ['language-math', 'math-inline'] }),
      el('code', { className: ['fixed', 'inset-0', 'bg-scrim'] }),
    ])
    const json = JSON.stringify(out)
    expect(json).toContain('language-math')
    // A pasted note must not get to wear the app's own layout classes.
    expect(json).not.toContain('inset-0')
    expect(json).not.toContain('bg-scrim')
  })

  it('prefixes an id so a note cannot clobber something the app reads', () => {
    const out = sanitize([el('div', { id: 'root' })])
    expect(JSON.stringify(out)).toContain('user-content-root')
  })
})

describe('a member of a team', () => {
  const at = (name: string) =>
    `Ask [@${name}](ctws://member/0199f0d6-0000-7000-8000-00000000000c) now`

  it.each([null, () => <button>a thing</button>])(
    'is the name, no link and nothing to press, whoever draws the mentions: %o',
    (draw) => {
      const html = renderToStaticMarkup(
        <MentionContext.Provider value={draw}>
          <NoteMarkdown source={at('Maya Lindqvist')} />
        </MentionContext.Provider>,
      )
      expect(html).toContain('<span class="note-member">@Maya Lindqvist</span>')
      expect(html).not.toMatch(/<a|<button|ctws:/)
    },
  )

  it('reads a name with brackets or Chinese letters as it is', () => {
    expect(render(at(String.raw`Maya \[art\] (London)`))).toContain('>@Maya [art] (London)</span>')
    expect(render(at('苏晴'))).toContain('>@苏晴</span>')
  })
})
