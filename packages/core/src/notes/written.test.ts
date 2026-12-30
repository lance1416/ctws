import { expect, it } from 'vitest'
import { carry, carryFrom, linesAt, textBefore, textChange, withPart } from './written'
it.each([
  ['Theirs\n\nMine', 'Theirs', 'Theirs THEIRS', 'Theirs THEIRS\n\nMine'],
  ['Theirs THEIRS\n\nMine', 'Theirs\n\nMine', 'Theirs\n\nMine MINE', 'Theirs THEIRS\n\nMine MINE'],
  ['A one\nB', 'A\nB', 'A two\nB', 'A two one\nB'],
  ['A more', 'A', 'A\n\nC', 'A more\n\nC'],
  ['A\n\nMine', 'A', '', 'Mine'],
  ['我今天去了北京', '我去了北京', '我去了北京和上海', '我今天去了北京和上海'],
  ['foot', 'foo', 'food', 'food foot'],
  ['x\r\ny', 'x\ny', 'x\ny z', 'x\ny z'],
  ['same', 'a', 'same', 'same'],
  ['See the red one', 'See my old one', 'See a new one', 'See a new the red one'],
  // Gone on with in a line, it is another writing: neither word counts as the other's.
  ['One two three', 'One', 'One two', 'One two two three'],
  ['One two', 'One', 'One two three', 'One two three two'],
])('%j from %j, mine %j: %j', (theirs, was, now, want) => {
  expect(carry(theirs, was, now)).toBe(want)
})
it('goes back', () => {
  for (const [a, b] of [
    ['', 'x'],
    ['abc', 'abXc'],
    ['aaa', 'aa'],
    ['one two', ''],
  ] as const)
    expect(textBefore(b, textChange(a, b))).toBe(a)
})
it('part', () => {
  expect(withPart('One, theirs', 'One two', { words: 'One', made: true })).toBe('One two, theirs')
  expect(withPart('A\n\nMine\n\nB', 'Mine2', { words: 'Mine', made: false })).toBe(
    'A\n\nMine2\n\nB',
  )
})
// Words of the two writers do not run together, and what one makes a block stays one.
it.each([
  // One deletes what was between two words.
  ['one | two', 'one | ', 'one', 'one two'],
  ['a\n- b\n- c', 'a\n- b\n- ', 'a\n- ', 'a\n- c'],
  ['foo bar end', 'foo bar', 'foo', 'foo end'],
  // Both write at one place.
  ['Theirs.', '', 'Mine.', 'Theirs.\n\nMine.'],
  ['- theirs', '', '- mine', '- theirs\n\n- mine'],
  ['Theirs\n\n\n', '', 'Mine', 'Theirs\n\nMine'],
  // A line just begun stays, and no words are no writing.
  ['Theirs', '', 'Mine\n', 'Theirs\n\nMine\n'],
  ['Theirs', '', ' \n', 'Theirs'],
  // Gone on with in whole lines, it is the one writing; within a line, another.
  ['start', '', 'start\nmore', 'start\nmore'],
  ['start', '', 'start more', 'start\n\nstart more'],
  ['x\nTheirs', 'x\n', 'x\nMine.', 'x\nMine. Theirs'],
  ['x\n- b\n', 'x\n', 'x\nmine', 'x\nmine\n- b\n'],
  ['x\n- ab', 'x\n', 'x\n- a', 'x\n- a\n- ab'],
  // Chinese goes on with no space, and no space comes into it.
  ['上海很好', '', '上海', '上海很好\n\n上海'],
  ['我去北京', '我去', '我去北京很好', '我去北京很好北京'],
  // A character written as several is one.
  ['a 👨‍👩‍👧 b', 'a 👨‍👩‍👧 b', 'a 👨‍👩‍👦 b', 'a 👨‍👩‍👦 b'],
  ['a b', 'a 👨‍👩‍👧 b', 'a 👨‍👩‍👦 b', 'a 👨‍👩‍👦b'],
])('%j from %j, mine %j: %j', (theirs, was, now, want) => {
  expect(carry(theirs, was, now)).toBe(want)
})

// What means one thing stays whole: where both change it, both are there, mine first.
const ANN = '[@Ann](ctws://person/11111111-1111-4111-8111-111111111111)'
const BOB = '[@Bob Cat](ctws://person/22222222-2222-4222-8222-222222222222)'
const CY = '[@Cy](ctws://person/33333333-3333-4333-8333-333333333333)'
it.each([
  ['a mention', 'ask _ now', ANN, BOB, CY, ' '],
  ['a link', 'read _ today', '[doc](https://a.de/x)', '[doc](https://a.de/y)', '[plan](b.md)', ' '],
  ['an image', '_', '![a](x.png)', '![a](y.png)', '![b](x.png)', ' '],
  ['an address', 'see _', 'https://a.de/x', 'https://a.de/y', 'https://a.de/z', ' '],
  ['an address with no end', 'see _.', 'www.a.de', 'www.a.de/y/', 'http://b.de/(z)', ' '],
  ['an email address', 'to _ now', 'ann@ex.org', 'bob@ex.com', 'cat@ex.net', ' '],
  ['a long email address', 'to _.', 'a.b+c@x-y.co.uk', 'a.b@x-y.co.uk', 'a.b+c@y.co', ' '],
  ['a date', 'due _', '2026-12-25', '2026-12-24', '2026-12-31', ' '],
  ['a time of day', 'at _.', '2026-12-25T14:30', '2026-12-25T15:00', '2026-12-25T09:15', ' '],
  ['a number', 'pay _ now', '1,500.00', '1,600.00', '2,500.00', ' '],
  ['a share', '_ done', '40%', '50%', '75%', ' '],
  ['a version', 'on _', 'v0.34.1', 'v0.34.2', 'v0.35.0', ' '],
  [
    'an id',
    'id _',
    '0f8fad5b-d9cb-469f-a165-70867728950e',
    '7c9e6679-7425-40de-944b-e07fc1f90ae7',
    'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
    ' ',
  ],
  ['a word of Chinese', '_开会', '明天', '后天', '今天', ''],
])('%s, changed on two sides', (_, around, was, theirs, mine, between) => {
  const text = (word: string) => around.replace('_', word)
  const got = carry(text(theirs), text(was), text(mine))
  expect(got).toBe(text(`${mine}${between}${theirs}`))
})

it.each([
  ['Call Ann\n\nthe plan', 'the plan', 'Call the plan', 'Call Ann\n\nCall the plan'],
  ['Call the plan', 'the plan', 'Call Ann\n\nthe plan', 'Call Ann\n\nCall the plan'],
  // My line is there as I have it: said once, so a writing sent again is not there twice.
  ['buy milk\n\nbuy eggs', 'eggs', 'buy eggs', 'buy milk\n\nbuy eggs'],
])('%j from %j, mine %j: %j', (theirs, was, now, want) => {
  expect(carry(theirs, was, now)).toBe(want)
})

/** Numbers that are the same every run. */
function dice(seed: number) {
  return (n: number) => (seed = (seed * 48271) % 2147483647) % n
}

it('keeps every word either writer put in, each writer’s in its order', () => {
  const between = [
    ' ',
    ' ',
    '\n',
    '\n\n',
    '. ',
    ', ',
    '\n- ',
    '\n| ',
    ' | ',
    '\n```\n',
    '\r\n',
    '！',
  ]
  const words = (t: string): string[] =>
    t.match(/\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu) ?? []
  const lost: unknown[] = []
  for (let run = 1; run <= 4000; run++) {
    const rnd = dice(run)
    let made = 0
    type Unit = [word: string, after: string]
    const unit = (owner: string): Unit => [
      rnd(4) ? `${owner}${made++}x` : String.fromCodePoint(0x4e00 + made++),
      between[rnd(between.length)]!,
    ]
    const units = (owner: string, n: number) => Array.from({ length: n }, () => unit(owner))
    const edited = (from: Unit[], owner: string) => {
      const out = [...from]
      for (let e = rnd(4); e >= 0; e--)
        out.splice(rnd(out.length + 1), rnd(3) ? rnd(4) : 0, ...units(owner, rnd(3)))
      return out
    }
    const base = units('b', rnd(8))
    const [was, now, theirs] = [base, edited(base, 'm'), edited(base, 't')].map((u) =>
      u.flat().join(''),
    ) as [string, string, string]
    const got = words(carry(theirs, was, now))
    const [mine, other, common] = [words(now), words(theirs), words(was)]
    const wanted = [
      ...[...mine, ...other].filter((w) => !common.includes(w)),
      ...common.filter((w) => mine.includes(w) && other.includes(w)),
    ]
    const made_up = got.filter((w) => !mine.includes(w) && !other.includes(w))
    /** Whether the words a writer put in stand in the result as that writer had them. */
    const isInOrder = (side: string[]) => {
      let at = 0
      return side.filter((w) => !common.includes(w)).every((w) => (at = got.indexOf(w, at) + 1) > 0)
    }
    const isWrong = made_up.length > 0 || wanted.some((w) => !got.includes(w))
    if (isWrong || !isInOrder(mine) || !isInOrder(other)) lost.push({ was, now, theirs })
  }
  expect(lost).toEqual([])
})

it.each([
  ['many lines, changed far apart', (i: number) => `line ${i}\n`, 3000],
  ['one long line, changed far apart', (i: number) => `w${i} `, 12000],
])('%s, stay one of each', (_, piece, n) => {
  const pieces = Array.from({ length: n }, (_, i) => piece(i))
  const was = pieces.join('')
  const now = ['mine ', ...pieces, 'mine'].join('')
  const theirs = pieces.with(n / 2, 'theirs ').join('')
  expect(carry(theirs, was, now)).toBe(['mine ', ...pieces.with(n / 2, 'theirs '), 'mine'].join(''))
})

it.each([
  ['nothing in common', 'ab cd\n', 'ef gh\n', 'ij kl\n'],
  ['line ends only', '\n', '\n', '\n'],
  ['one line, all the same words', 'a ', 'a a ', 'b a '],
  ['spaces', ' ', '  ', '\t'],
  ['marks', 'a\u0301', '\u0301', 'e\u0301'],
  // What could be gone over again and again by the pattern of a link or an address.
  ['brackets', '[', '[a](', '[x]'],
  ['one link’s words', '[a ', '[a [b]', '](('],
  ['addresses', 'www.', 'http://.', 'https://x. '],
  ['email addresses', 'a.', 'a@b.', '-_a@'],
  ['figures', '1.', '1-', '1%'],
  ['Chinese', '明天开会', '我们去北京', '上海'],
])('%s, 100,000 characters each, is soon merged', { timeout: 5000 }, (_, one, two, three) => {
  const long = (s: string) => s.repeat(Math.floor(100_000 / s.length)) + 'x'
  const [was, now, theirs] = [long(one), long(two), long(three)]
  const got = carry(theirs, was, now)
  withPart(got, now, { words: was, made: false })
  withPart(got, now, { words: was, made: true })
  carryFrom(got, now, [{ save: null, ...textChange(was, now) }])
  linesAt(was, long(two).slice(50_000))
  // Sure to overrun the test's time where a step is quadratic.
  expect(got.length).toBeGreaterThan(0)
})
// What one wrote is not taken for the other's like words: taking it away again leaves theirs.
it.each([
  ['Call the bank', '', 'Call', 'Call the bank\n\nCall'],
  ['Call Ann and the plan', 'the plan', 'Call the plan', 'Call Call Ann and the plan'],
  ['see Annex', 'see', 'see Ann', 'see Ann Annex'],
])('%j from %j, mine %j: %j, and mine can be taken back', (theirs, was, mine, both) => {
  expect(carry(theirs, was, mine)).toBe(both)
  expect(carry(both, mine, was)).toBe(theirs)
})

it('does not break a line that two writers changed', () => {
  expect(carry('One, by another\n\nMore', 'One, and on', 'One, at last')).toBe(
    'One, at last by another\n\nMore',
  )
})

// The line ends a writer has just typed stay where nothing comes after them: the caret is there.
it.each([
  ['Mine', 'Mine\n', true, 'Mine\n'],
  ['Theirs\n\nMine', 'Mine\n', false, 'Theirs\n\nMine\n'],
  ['Mine', 'Mine mo\n', true, 'Mine mo\n'],
  ['Theirs\n\nMine', 'Mine mo\n', false, 'Theirs\n\nMine mo\n'],
  // Words of others after the part: its line ends go, and theirs stay.
  ['Mine\n\nTheirs\n', 'Mine mo\n\n\n', false, 'Mine mo\n\nTheirs\n'],
  ['Mine\n\nTheirs\n', 'Mine mo\n\n\n', true, 'Mine mo\n\nTheirs\n'],
  ['Mine\n\nTheirs', 'Mine\n', false, null],
  ['Mine\n\nTheirs', 'Mine\n', true, null],
  // Rewritten since, words sent again with one more line end are not added again.
  ['Rewritten', 'Mine\n', false, null],
  ['Mine', 'Mine', true, null],
])('a part in %j, now %j, made %j: %j', (text, words, made, want) => {
  expect(withPart(text, words, { words: 'Mine', made })).toBe(want)
})
it('takes a line end back out of the text', () => {
  expect(withPart('Mine\n', 'Mine', { words: 'Mine\n', made: true })).toBe('Mine')
})

// Order. What is added above or below a changed line stays there, whoever wrote which.
it.each([
  ['a\nFirst\nOneni\nb', 'a\nOneni\nb', 'a\nOne\nb', 'a\nFirst\nOne\nb'],
  ['First\nOne', 'One', 'Ones', 'First\nOnes'],
  ['> First\nOne two', 'One two', 'Two one two', '> First\nTwo one two'],
  // The first and last line, the first and last word.
  ['one two\nthree', 'one two\nthree\n', 'one two\nthree\nfour', 'one two\nthree\nfour'],
  ['one two\nthree', 'one two', 'ones two', 'ones two\nthree'],
  ['one two\nthree', 'one two', 'one twos', 'one twos\nthree'],
  ['top\nb\nc', 'b\nc', 'b\ncs', 'top\nb\ncs'],
  ['a\nb\nend', 'a\nb', 'a\nbs', 'a\nbs\nend'],
  ['a\nb\n', 'a\nb', 'as\nb', 'as\nb\n'],
  // The last line taken away, and one added.
  ['a', 'a\nb', 'as\nb', 'as'],
  // A list item or a heading directly above a changed one.
  ['- new\n- one item', '- one item', '- one items', '- new\n- one items'],
  ['## Head\nbody text', 'body text', 'Body text', '## Head\nBody text'],
  // A line divided in two, and two joined.
  ['One two\nthree', 'One two\nthree', 'One\ntwo\nthree', 'One\ntwo\nthree'],
  ['One 2\nx', 'One two\nx', 'One\ntwo\nx', 'One\n2\nx'],
  ['Uno two', 'One two', 'One\ntwo', 'Uno\ntwo'],
  ['one\ntwo more', 'one\ntwo', 'one two', 'one two more'],
  ['ones\ntwo', 'one\ntwo', 'one two', 'ones two'],
  // A paragraph divided, or made a list, with words changed in it elsewhere.
  ['One two\n\nthree four', 'One two three four', 'One two three fours', 'One two\n\nthree fours'],
  ['- One\n- two\n- three', 'One two three', 'One two threes', '- One\n- two\n- threes'],
  // A line taken away by one and written on by the other is a line still.
  ['One, two by another\n\nMine', 'One, two', '', ' by another\n\nMine'],
  // A word taken away by one, while the other joins its line to the first, is gone.
  ['aa0 cc3\n', 'aa0\n\nbb1\ndd2！cc3\n', 'aa0\n\nbb1\n', 'aa0 '],
  // Chinese.
  ['新的\n我去北京', '我去北京', '我们去北京', '新的\n我们去北京'],
  ['我去北京\n好', '我去北京', '我去上海', '我去上海\n好'],
])('%j from %j, mine %j: %j, either way round', (one, was, other, want) => {
  expect(carry(one, was, other)).toBe(want)
  expect(carry(other, was, one)).toBe(want)
})

it('puts changes to different lines where each writer had them', () => {
  const wrong: unknown[] = []
  for (let run = 1; run <= 6000; run++) {
    const rnd = dice(run)
    const word = () =>
      rnd(5)
        ? Array.from({ length: 3 + rnd(4) }, () => 'abcdefghijklmnopqrstuvwxyz'[rnd(26)]).join('')
        : String.fromCodePoint(0x4e00 + rnd(5000))
    const line = () =>
      (rnd(5) ? '' : ['- ', '> ', '## '][rnd(3)]!) +
      Array.from({ length: 1 + rnd(3) }, word).join(' ')
    const base = Array.from({ length: rnd(6) }, line)
    // Each line is one writer's to change, and each gap between lines one writer's to add in.
    const owner = base.map(() => rnd(2))
    const gap = Array.from({ length: base.length + 1 }, () => rnd(2))
    const changed = (l: string): string | null => {
      const words = l.split(' ')
      const first = /^(-|>|##)$/.test(words[0]!) ? 1 : 0
      const at = rnd(2) ? first : first + rnd(words.length - first)
      const kind = rnd(7)
      if (kind === 0) words.splice(at, 0, word())
      else if (kind === 1 && words[at]!.length > 1) words[at] = words[at]!.slice(0, -1)
      else if (kind === 2) words[at] = `${words[at]!}s`
      else if (kind === 3 && words.length - first > 1) words[at] = word()
      else if (kind === 4) words.push(word())
      // Taken away.
      else if (kind === 5) return null
      // Divided in two.
      else if (kind === 6 && words.length - first > 1) {
        const cut = first + 1 + rnd(words.length - first - 1)
        return `${words.slice(0, cut).join(' ')}\n${words.slice(cut).join(' ')}`
      } else words[at] = `${words[at]!},`
      return words.join(' ')
    }
    const edits = base.map((l) => (rnd(2) ? changed(l) : l))
    const added = gap.map(() => (rnd(3) ? [] : Array.from({ length: 1 + rnd(2) }, line)))
    const end = rnd(2) ? '\n' : ''
    // Lines one writer took away, with others added and none of its kept between, read the same
    // as lines changed: which of them is which is not to be known from the text.
    const isUnknowable = [0, 1].some((writer) => {
      let [isGone, isAdded] = [false, false]
      return gap.some((who, i) => {
        isAdded ||= who === writer && added[i]!.length > 0
        const line = i < base.length && owner[i] === writer ? edits[i]! : base[i]
        isGone ||= line === null
        const found = isGone && isAdded
        if (line !== null && line === base[i]) [isGone, isAdded] = [false, false]
        return found
      })
    })
    if (isUnknowable) continue
    const text = (writer: number[]) => {
      const lines = gap.flatMap((who, i) => {
        const own = i < base.length ? [writer.includes(owner[i]!) ? edits[i]! : base[i]!] : []
        return [...(writer.includes(who) ? added[i]! : []), ...own.filter((l) => l !== null)]
      })
      return lines.length > 0 ? lines.join('\n') + end : ''
    }
    const [was, now, theirs, want] = [[], [0], [1], [0, 1]].map(text) as [
      string,
      string,
      string,
      string,
    ]
    // Line ends after the last words are the last writer's own to have or not.
    const bare = (t: string) => t.replace(/\n+$/, '')
    const got = carry(theirs, was, now)
    if (bare(got) !== bare(want)) wrong.push({ was, now, theirs, got, want })
  }
  wrong.sort((a, b) => JSON.stringify(a).length - JSON.stringify(b).length)
  expect([wrong.length, wrong.slice(0, 5)]).toEqual([0, []])
})

const told = (known: string, sent: string[], body: string) => [
  { save: null, ...textChange(known, body) },
  ...sent.map((text, i) => ({ save: i + 1, ...textChange(text, body) })),
]

it.each([
  ['the save written last', 's\nwrong words\nother', 1, 's', 's\nother'],
  ['the text last read, where none is written', 's\nother', undefined, 's', 's\nother'],
  ['the text last read, where the one written is not told', 's a', 7, 's a b c', 's a b c a'],
])('is written from %s', (_, theirs, last, body, want) => {
  expect(carryFrom(theirs, body, told('s', ['s\nwrong words'], body), last)).toBe(want)
})

it('takes no word away, whichever of the texts sent is stored', () => {
  const lost: unknown[] = []
  for (let run = 1; run <= 4000; run++) {
    const rnd = dice(run)
    let made = 0
    const add = (text: string, who: string) => {
      const words = text.split(/(?<=[ \n])/)
      const at = rnd(words.length + 1)
      const word = `${who}${made++}`
      words.splice(at, 0, at === words.length ? `${rnd(2) ? ' ' : '\n'}${word}` : `${word} `)
      return words.join('')
    }
    const known = 'k0 k1\nk2'
    const sent: string[] = []
    let text = known
    for (let i = 1 + rnd(4); i > 0; i--) {
      text = rnd(4) ? add(text, 'w') : text.replace(/w\d+[ \n]?/, '')
      sent.push(text)
    }
    const landed = rnd(sent.length + 1)
    let theirs = landed === sent.length ? known : sent[landed]!
    for (let i = rnd(3); i > 0; i--) theirs = add(theirs, 'o')
    const body = rnd(2) ? add(text, 'w') : text.replace(/w\d+[ \n]?/, '')
    // At times the one stored is no longer told.
    const tells = rnd(5) ? sent : sent.filter((_, i) => i !== landed)
    const last = landed === sent.length ? undefined : landed + 1
    const from = told(known, tells, body).map((f, i) => ({
      ...f,
      save: i === 0 ? null : sent.indexOf(tells[i - 1]!) + 1,
    }))
    const got: string[] = carryFrom(theirs, body, from, last).match(/[kwo]\d+/g) ?? []
    const wanted = [...(body.match(/w\d+/g) ?? []), ...(theirs.match(/o\d+/g) ?? [])]
    if (wanted.some((w) => !got.includes(w))) lost.push({ known, sent, tells, theirs, body })
  }
  expect([lost.length, lost.slice(0, 3)]).toEqual([0, []])
})
