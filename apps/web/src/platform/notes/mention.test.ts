import { describe, expect, it } from 'vitest'
import { mentionsAsLinks, mentionsAsWords, storedRange } from './mention'

const MIRA = 'ctws://person/0199f0d6-0000-7000-8000-000000000001'
const MIRA_CO = 'ctws://organisation/0199f0d6-0000-7000-8000-000000000002'

const words = (stored: string) => mentionsAsWords(stored).text
/** What is stored once `stored`, as words, is made into `next` by one change. */
const typed = (stored: string, next: string, links: Record<string, string> = {}) =>
  mentionsAsLinks(stored, next, new Map(Object.entries(links)))

describe('mentions while notes are typed', () => {
  it('shows a mention as its words, and gives it back its link when saved', () => {
    const stored = `Ask [@Mira Chen](${MIRA}) which questions came up.`
    expect(words(stored)).toBe('Ask @Mira Chen which questions came up.')
    expect(typed(stored, words(stored))).toBe(stored)
    expect(typed(stored, `${words(stored)} Then go.`)).toBe(`${stored} Then go.`)
    expect(typed(stored, `Now ${words(stored)}`)).toBe(`Now ${stored}`)
  })

  it('links words chosen from the list, the longer first', () => {
    const links = { '@Mira': MIRA_CO, '@Mira Chen': MIRA }
    expect(typed('Ask @mi', 'Ask @Mira Chen ', links)).toBe(`Ask [@Mira Chen](${MIRA}) `)
    expect(typed('Ask @mi', 'Ask @Mira ', links)).toBe(`Ask [@Mira](${MIRA_CO}) `)
  })

  it('keeps two things of one name apart', () => {
    const two = `[@Alex Kim](${MIRA}) and [@Alex Kim](${MIRA_CO})`
    expect(typed(two, '@Alex Kim and @Alex Kim, both')).toBe(`${two}, both`)
    expect(typed(two, '@Alex Kim or @Alex Kim')).toBe(two.replace('and', 'or'))
    expect(typed(two, 'So @Alex Kim and @Alex Kim')).toBe(`So ${two}`)
    expect(typed(two, ' and @Alex Kim')).toBe(` and [@Alex Kim](${MIRA_CO})`)
  })

  it('a mention typed into is words, and itself again once they are put back', () => {
    const two = `[@Alex Kim](${MIRA}) and [@Alex Kim](${MIRA_CO})`
    const links = new Map([['@Alex Kim', MIRA]])
    const cut = mentionsAsLinks(two, '@Alex Kim and @Alex Ki', links)
    expect(cut).toBe(`[@Alex Kim](${MIRA}) and @Alex Ki`)
    expect(mentionsAsLinks(cut, '@Alex Kim and @Alex Kim', links)).toBe(two)
  })

  it('leaves other links and plain text as they are', () => {
    const plain = 'See [the doc](https://example.com) and @nobody.'
    expect(words(plain)).toBe(plain)
    expect(typed(plain, `${plain} Yes`)).toBe(`${plain} Yes`)
  })

  it('has the brackets of a name in its words, and stores them so the link holds', () => {
    const stored = String.raw`Ask [@Mira \[ext\] Chen](${MIRA}) now`
    expect(words(stored)).toBe('Ask @Mira [ext] Chen now')
    expect(typed(stored, 'Ask @Mira [ext] Chen now.')).toBe(`${stored}.`)
    expect(typed('@mi', '@Mira [ext] Chen ', { '@Mira [ext] Chen': MIRA })).toBe(
      String.raw`[@Mira \[ext\] Chen](${MIRA}) `,
    )
    const at = words(stored).indexOf('Chen')
    expect(stored.slice(...storedRange(stored, at, at + 4))).toBe('Chen')
  })

  it('has the backticks and dollars of a name in its words, stored with a `\\` or without', () => {
    const stored = String.raw`[@Mira \`x\` \$5 Chen](${MIRA})`
    for (const text of [stored, stored.replaceAll('\\', '')]) {
      expect(words(text)).toBe('@Mira `x` $5 Chen')
      expect(typed(text, '@Mira `x` $5 Chen now')).toBe(`${text} now`)
      const at = words(text).indexOf('Chen')
      expect(text.slice(...storedRange(text, at, at + 4))).toBe('Chen')
    }
  })
})

describe('a place in the words as a place in the stored text', () => {
  const MENTION = `[@Mira Chen](${MIRA})`
  const stored = `Ask ${MENTION} for the deck, ${MENTION}${MENTION}.`
  const { text } = mentionsAsWords(stored)
  /** What is stored between the ends of `words`, at their nth place in the text. */
  const selected = (words: string, from = text.indexOf(words)) =>
    stored.slice(...storedRange(stored, from, from + words.length))

  it('is the same before a mention, and moves by its address after one', () => {
    expect(selected('Ask')).toBe('Ask')
    expect(selected('deck')).toBe('deck')
    expect(storedRange(stored, text.length, text.length)).toEqual([stored.length, stored.length])
  })

  it('takes a mention whole when its words are selected whole', () => {
    expect(selected('@Mira Chen')).toBe(MENTION)
    expect(selected('Ask @Mira Chen for')).toBe(`Ask ${MENTION} for`)
    expect(selected('@Mira Chen', text.lastIndexOf('@'))).toBe(MENTION)
  })

  it('stops at the edge of a mention beside the selection', () => {
    expect(selected('Ask ')).toBe('Ask ')
    expect(selected(' for')).toBe(' for')
  })

  it('stays inside the words of a mention', () => {
    expect(selected('Mira')).toBe('Mira')
    expect(selected('Chen')).toBe('Chen')
  })

  it('takes the whole of a mention it ends partway through, never half its link', () => {
    expect(selected('Ask @Mira')).toBe(`Ask ${MENTION}`)
    expect(selected('Chen for')).toBe(`${MENTION} for`)
    expect(selected('Chen@Mira')).toBe(MENTION + MENTION)
  })

  it('puts a caret outside a mention at its edges, and in its words within them', () => {
    const caret = (at: number) => storedRange(stored, at, at)[0]
    const [first, last] = [text.indexOf('@Mira'), text.indexOf('@Mira') + '@Mira Chen'.length]
    expect(caret(first)).toBe(stored.indexOf('['))
    expect(caret(first + 5)).toBe(stored.indexOf(' Chen'))
    expect(caret(last)).toBe(stored.indexOf(' for'))
  })
})
