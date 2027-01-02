import { idFrom, userId } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import {
  asLinkWords,
  fromLinkWords,
  mentionLink,
  linkWords,
  memberIn,
  memberMention,
  mentionAddress,
  mentionsIn,
} from './mentions'
import { headingWords } from './notes/headingWords'
import { untagged } from './notes/lineTask'
import { unlinkedIn } from './unlinked'

const mira = '0199f1a2-0000-7000-8000-000000000001'
const amazon = '0199f1a2-0000-7000-8000-000000000002'

describe('a sentence with an abbreviation in it', () => {
  it('keeps "Mr." inside the sentence, and still splits at a full stop before a space', () => {
    const m = `ctws://person/${'0190a7c2-6f00-7000-8000-00000000000a'}`
    const text = `Mr. Smith 和 [@Mira](${m}) 说了。后面一句。 她说 OK. 然后 [@Mira](${m}) 走了.`
    expect(mentionsIn(text).map((x) => x.excerpt)).toEqual([
      `Mr. Smith 和 [@Mira](${m}) 说了。`,
      `然后 [@Mira](${m}) 走了.`,
    ])
  })
})

describe('mentionsIn', () => {
  it('finds a mention and keeps the sentence it is in', () => {
    const text = `Ask around first. [@Mira Chen](ctws://person/${mira}) said she can look at the CV. Then apply.`
    expect(mentionsIn(text)).toEqual([
      {
        type: 'person',
        id: mira,
        excerpt: `[@Mira Chen](ctws://person/${mira}) said she can look at the CV.`,
      },
    ])
  })

  it('splits sentences on Chinese full stops and line breaks too', () => {
    const text = `[@Mira Chen](ctws://person/${mira}) 说可以帮忙看简历。下周再问。\n[@Amazon](ctws://task/${amazon}) 的截止是周五`
    expect(mentionsIn(text).map((m) => [m.type, m.excerpt])).toEqual([
      ['person', `[@Mira Chen](ctws://person/${mira}) 说可以帮忙看简历。`],
      ['task', `[@Amazon](ctws://task/${amazon}) 的截止是周五`],
    ])
  })

  it('counts one thing mentioned twice in one sentence once, and in two sentences twice', () => {
    const once = `[@A](ctws://person/${mira}) and [@A again](ctws://person/${mira}) met.`
    expect(mentionsIn(once)).toHaveLength(1)
    const twice = `[@A](ctws://person/${mira}) came. [@A](ctws://person/${mira}) left.`
    expect(mentionsIn(twice)).toHaveLength(2)
  })

  it('ignores links that are not mentions, and addresses of kinds it does not know', () => {
    const text = `See [the doc](https://example.com) and [@x](ctws://gossip/${mira}) and [plain](ctws://person/${mira}).`
    expect(mentionsIn(text)).toEqual([])
  })

  it('reads an id in upper case as the same thing', () => {
    expect(mentionsIn(`[@A](ctws://person/${mira.toUpperCase()}).`)[0]?.id).toBe(mira)
  })

  it('has nothing to say about empty text', () => {
    expect(mentionsIn(null)).toEqual([])
    expect(mentionsIn('')).toEqual([])
  })

  it('reads links as their words, one an excerpt cut off included', () => {
    expect(linkWords(`Ask [@Mira Chen](ctws://person/${mira}) which questions came up.`)).toBe(
      'Ask @Mira Chen which questions came up.',
    )
    expect(linkWords('See [the doc](https://example.com).')).toBe('See the doc.')
    expect(linkWords(`Ask [@Mira Chen](ctws://person/${mira.slice(0, 8)}`)).toBe('Ask @Mira Chen')
    expect(linkWords('No links [here] (or there).')).toBe('No links [here] (or there).')
  })

  it('holds a name with brackets in its words, and says it as it reads', () => {
    const at = mentionLink('person', mira, 'Mira [ext] Chen')
    expect(at).toBe(String.raw`[@Mira \[ext\] Chen](ctws://person/${mira})`)
    expect(mentionsIn(`Ask ${at} now.`)).toEqual([
      { type: 'person', id: mira, excerpt: `Ask ${at} now.` },
    ])
    expect(linkWords(`Ask ${at} now.`)).toBe('Ask @Mira [ext] Chen now.')
    expect(fromLinkWords(asLinkWords(String.raw`a\[b]\\c`))).toBe(String.raw`a\[b]\\c`)
  })

  it('holds a name with backticks or dollars in its words, and reads one stored without the `\\`', () => {
    const name = 'Ship `a` for $5 or $6'
    const at = mentionLink('person', mira, name)
    expect(at).toBe(String.raw`[@Ship \`a\` for \$5 or \$6](ctws://person/${mira})`)
    expect(mentionsIn(`Ask ${at} now.`)).toHaveLength(1)
    expect(linkWords(at)).toBe(`@${name}`)
    expect(headingWords(at)).toBe(`@${name}`)
    expect(headingWords('\\` is no \\`code\\`, `b` is, a\\\\`c` too')).toBe(
      '` is no `code`, b is, a\\c too',
    )
    expect(untagged(`- [ ] Ship for $5 ${mentionLink('task', mira, 'Ship for $5')}`)).toBe(
      '- [ ] Ship for $5',
    )
    const old = `[@${name}](ctws://person/${mira})`
    expect(mentionsIn(`Ask ${old} now.`)).toHaveLength(1)
    expect(linkWords(old)).toBe(`@${name}`)
    expect(untagged(`- [ ] Ship for $5 [@Ship for $5](ctws://task/${mira})`)).toBe(
      '- [ ] Ship for $5',
    )
    expect(fromLinkWords(asLinkWords('\\`\\$'))).toBe('\\`\\$')
  })

  it('reads a bracket with a `\\` before it as text', () => {
    const link = `[@Mira](ctws://person/${mira})`
    expect(mentionsIn(String.raw`a \${link}`)).toEqual([])
    expect(mentionsIn(String.raw`a \\${link}`)).toHaveLength(1)
    expect(mentionsIn(`a [b ${link}`)).toHaveLength(1)
  })

  it('reads one in code as text, and those around it as mentions', () => {
    const link = `[@Mira](ctws://person/${mira})`
    const count = (text: string) => mentionsIn(text).length
    expect(count(`\`${link}\``)).toBe(0)
    expect(count(`\`\`a \` ${link}\`\` b`)).toBe(0)
    expect(count(`one\n\n\`\`\`md\n${link}\n\`\`\`\n`)).toBe(0)
    expect(count(`~~~\n\`\`\`\n${link}`)).toBe(0)
    expect(count(`\`a\` ${link} \`b\``)).toBe(1)
    expect(count(`a \` b ${link}`)).toBe(1)
    expect(count(`a \` b\n\n${link} \``)).toBe(1)
    expect(count(`a \\\` ${link} \``)).toBe(1)
    expect(count(`\`\`\`\ncode\n\`\`\`\n${link}. \`${link}\` b ${link}`)).toBe(2)
  })

  it.each([
    '`',
    '``` ',
    '` ``',
    '[@',
    String.raw`\[@`,
    String.raw`\\\[@`,
    '[a](',
    '[@a](ctws://',
    '\\',
  ])('is quick with a long text of %s', (piece) => {
    const text = piece.repeat(100_000 / piece.length)
    const from = Date.now()
    mentionsIn(text)
    linkWords(text.slice(0, 200))
    unlinkedIn(text, ['Mira Chen'], { type: 'person', id: mira })
    expect(Date.now() - from).toBeLessThan(500)
  })

  it('writes the address the editor inserts', () => {
    expect(mentionAddress('person', mira)).toBe(`ctws://person/${mira}`)
  })
})

describe('a member of a team in a text', () => {
  const maya = idFrom(userId, '0199f1a2-0000-7000-8000-00000000000c')

  it('is a name with an address of its own, and mentions no thing', () => {
    const at = memberMention('Maya Lindqvist', maya)
    expect(at).toBe(`[@Maya Lindqvist](ctws://member/${maya})`)
    expect(mentionsIn(`Ask ${at} first.`)).toEqual([])
    // What is beside it in the sentence is mentioned as ever.
    const both = `${at} asks ${mentionLink('task', amazon, 'Amazon')}.`
    expect(mentionsIn(both)).toEqual([{ type: 'task', id: amazon, excerpt: both }])
  })

  it.each(['苏晴', 'Maya [art] Lindqvist', 'Maya (London)', 'Ma]ya', String.raw`Ma\ya`, 'Ma)ya'])(
    'reads %s as it is written',
    (name) => {
      const at = memberMention(name, maya)
      expect(linkWords(`Ask ${at}.`)).toBe(`Ask @${name}.`)
      expect(mentionsIn(at)).toEqual([])
      // A name in it is no place to make a mention of somebody of one’s own.
      expect(unlinkedIn(at, [name], { type: 'person', id: mira })).toEqual([])
    },
  )

  it('is known by its address, in either case, and nothing else is', () => {
    expect(memberIn(`ctws://member/${maya}`)).toBe(maya)
    expect(memberIn(`CTWS://Member/${maya.toUpperCase()}`)).toBe(maya)
    for (const other of [undefined, '', `ctws://person/${maya}`, 'ctws://member/me', `x${maya}`])
      expect(memberIn(other)).toBeNull()
  })
})
