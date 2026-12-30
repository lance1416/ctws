import { describe, expect, it } from 'vitest'
import { headingsOf } from './headings'

const words = (body: string) => headingsOf(body).map((h) => h.words)

describe('headingsOf', () => {
  it('lists a note’s headings for its block’s little contents', () => {
    const body = '## Updates\n- one\n\n## Decisions\ntext\n### Risks ##\n#not a heading\n## Actions'
    expect(words(body)).toEqual(['Updates', 'Decisions', 'Risks', 'Actions'])
  })

  it('gives their words, not the Markdown they are written in', () => {
    const body =
      '# H1 one **bold** [a](https://example.com/h1)\n## `code` and *more* ##\n## ![](x.png)'
    expect(words(body)).toEqual(['H1 one bold a', 'code and more'])
  })

  it('knows where each starts, none in a code fence', () => {
    expect(headingsOf('a\r\n# One\n\n```\n# not\n```\n#### deep\n# One')).toEqual([
      { words: 'One', offset: 2 },
      { words: 'One', offset: 33 },
    ])
  })

  it('stops at six, so the head keeps its room', () => {
    const body = Array.from({ length: 8 }, (_, i) => `## Part ${i + 1}`).join('\n')
    expect(headingsOf(body)).toHaveLength(6)
  })
})
