import { describe, expect, it } from 'vitest'
import { outlineOf, sectionInSight } from './outline'

describe('a note’s outline', () => {
  it('lists its headings in order, each as far in as it is below the highest, marks gone', () => {
    const text = 'Intro\n\n## Before the **round**\n\n### Chance a retry collides\n\n# Numbers'
    expect(outlineOf(text).map((h) => [h.words, h.depth])).toEqual([
      ['Before the round', 2],
      ['Chance a retry collides', 3],
      ['Numbers', 1],
    ])
    const depths = (levels: number[]) =>
      outlineOf(levels.map((n) => `${'#'.repeat(n)} H`).join('\n')).map((h) => h.depth)
    // `####` and below are drawn alike, and are one step here too.
    expect(depths([1, 2, 3, 4, 5, 6])).toEqual([1, 2, 3, 4, 4, 4])
    expect(depths([3, 2, 4])).toEqual([2, 1, 3])
    expect(depths([5, 6])).toEqual([1, 1])
  })

  it('shows the words of a link, of code, of a mention and of what is marked, as they read', () => {
    const words = (heading: string) => outlineOf(`## ${heading}`)[0]?.words
    for (const [heading, read] of [
      ['A [plan](https://example.com/a) to read', 'A plan to read'],
      ['A [**big** plan](https://example.com/a_(b) "Title")', 'A big plan'],
      ['[a [b] c](<https://example.com/a b>)', 'a [b] c'],
      ['See [the plan][1]', 'See the plan'],
      ['See <https://example.com/a_b_c>', 'See https://example.com/a_b_c'],
      ['See https://example.com/a_b_c', 'See https://example.com/a_b_c'],
      ['With [@Mira Chen](ctws://person/01a18f86-c7d2-7431-b071-f14f685fdd6f)', 'With @Mira Chen'],
      ['**Bold *and* italic**, _thin_ and ~~gone~~', 'Bold and italic, thin and gone'],
      ['***both*** and __bold__', 'both and bold'],
      ['_a _b_ c_ and _snake_case x_', 'a b c and snake_case x'],
      ['__bold _and thin_ too__', 'bold and thin too'],
      ['An _open word and __another', 'An _open word and __another'],
      ['Set `retry_after*2*` in snake_case_name', 'Set retry_after*2* in snake_case_name'],
      ['`[a](b)` is a link', '[a](b) is a link'],
      ['2 * 3 * 4, \\*not\\* italic', '2 * 3 * 4, *not* italic'],
      ['三点**开会**了', '三点开会了'],
      ['A picture ![of it](https://example.com/a.png)', 'A picture of it'],
      ['Cost [draft] (maybe)', 'Cost [draft] (maybe)'],
      ['Math $a_1 + b_2$ and \\$5', 'Math a_1 + b_2 and $5'],
      ['From $5 to $6', 'From $5 to $6'],
      ['Footnote[^1]', 'Footnote'],
      ['A &amp; B &#8594; &#x43; &lt;*b*&gt; &nope;', 'A & B → C <b> &nope;'],
    ] as const)
      expect(words(heading), heading).toBe(read)
  })

  it('reads a very long heading of marks never closed', () => {
    // Each read on to the end takes longer than a test may.
    const heading = '_a '.repeat(60_000).trim()
    expect(outlineOf(`## ${heading}`)[0]?.words).toBe(heading)
  })

  it('leaves out what is inside a code fence, and a `#` with no words', () => {
    const text = '```sh\n# a comment\n```\n#\n#nospace\n## Real'
    expect(outlineOf(text).map((h) => h.words)).toEqual(['Real'])
  })

  it('knows where each starts, for the jump', () => {
    const text = 'ab\n## Two'
    expect(outlineOf(text)[0]!.offset).toBe(3)
  })

  it('finds them in a note of CRLF lines, where the editor has them', () => {
    // The editor counts each line end as one.
    expect(outlineOf('ab\r\n## Two\r\n\r\n## Three\r\n')).toEqual(
      outlineOf('ab\n## Two\n\n## Three\n'),
    )
    expect(outlineOf('ab\r\n## Two')[0]!.offset).toBe(3)
  })

  it('marks the section in sight: the first heading at or below the top, else the last', () => {
    const headings = outlineOf('top\n## A\nmid\n## B\nend')
    expect(sectionInSight(headings, 0)?.words).toBe('A')
    expect(sectionInSight(headings, 'top\n## A\nmi'.length)?.words).toBe('B')
    expect(sectionInSight(headings, 'top\n## A\nmid\n## B\ne'.length)?.words).toBe('B')
    expect(sectionInSight([], 0)).toBeNull()
  })
})
