import { describe, expect, it } from 'vitest'
import { mentionsAsLinks, mentionsAsWords, storedRange } from './mention'

const MIRA = 'ctws://person/0199f0d6-0000-7000-8000-000000000001'
const MIRA_CO = 'ctws://organisation/0199f0d6-0000-7000-8000-000000000002'

describe('mentions while notes are typed', () => {
  it('shows a mention as its words, and gives it back its link when saved', () => {
    const stored = `Ask [@Mira Chen](${MIRA}) which questions came up.`
    const { text, links } = mentionsAsWords(stored)
    expect(text).toBe('Ask @Mira Chen which questions came up.')
    expect(mentionsAsLinks(text, links)).toBe(stored)
  })

  it('keeps what was typed around it, and a mention written twice is linked twice', () => {
    const { text, links } = mentionsAsWords(`[@Mira Chen](${MIRA}) and again`)
    expect(mentionsAsLinks(`Before. ${text}, @Mira Chen.`, links)).toBe(
      `Before. [@Mira Chen](${MIRA}) and again, [@Mira Chen](${MIRA}).`,
    )
  })

  it('links the longer words first, so a shorter mention inside them is left alone', () => {
    const { text, links } = mentionsAsWords(`[@Mira](${MIRA_CO}) [@Mira Chen](${MIRA})`)
    expect(text).toBe('@Mira @Mira Chen')
    expect(mentionsAsLinks(text, links)).toBe(`[@Mira](${MIRA_CO}) [@Mira Chen](${MIRA})`)
  })

  it('leaves other links and plain text as they are', () => {
    const plain = 'See [the doc](https://example.com) and @nobody.'
    const { text, links } = mentionsAsWords(plain)
    expect(text).toBe(plain)
    expect(mentionsAsLinks(text, links)).toBe(plain)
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
