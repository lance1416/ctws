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
  ['One two three', 'One', 'One two', 'One two three'],
  ['One two', 'One', 'One two three', 'One two three'],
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
  ['Theirs.', '', 'Mine.', 'Mine.\n\nTheirs.'],
  ['- theirs', '', '- mine', '- mine\n\n- theirs'],
  ['x\nTheirs', 'x\n', 'x\nMine.', 'x\nMine. Theirs'],
  ['x\n- b\n', 'x\n', 'x\nmine', 'x\nmine\n- b\n'],
  ['x\n- ab', 'x\n', 'x\n- a', 'x\n- a\n- ab'],
  // Chinese goes on with no space, and no space comes into it.
  ['上海很好', '', '上海', '上海很好'],
  ['我去北京', '我去', '我去北京很好', '我去北京很好'],
  // A character written as several is one.
  ['a 👨‍👩‍👧 b', 'a 👨‍👩‍👧 b', 'a 👨‍👩‍👦 b', 'a 👨‍👩‍👦 b'],
  ['a b', 'a 👨‍👩‍👧 b', 'a 👨‍👩‍👦 b', 'a 👨‍👩‍👦b'],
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
])('%s, 100,000 characters each, is soon merged', { timeout: 5000 }, (_, one, two, three) => {
  const long = (s: string) => s.repeat(Math.floor(100_000 / s.length)) + 'x'
  const [was, now, theirs] = [long(one), long(two), long(three)]
  const got = carry(theirs, was, now)
  withPart(got, now, { words: was, made: false })
  withPart(got, now, { words: was, made: true })
  linesAt(was, long(two).slice(50_000))
  // Sure to overrun the test's time where a step is quadratic.
  expect(got.length).toBeGreaterThan(0)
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

// The server has forgotten which save it wrote last: what was sent tells what it may have.
const told = (known: string, sent: string[], body: string) => [
  { save: null, ...textChange(known, body) },
  ...sent.map((text, i) => ({ save: i + 1, ...textChange(text, body) })),
]

it.each([
  ['the save that landed', 's\nwrong words\nother', 's', ['s\nwrong words'], 's', 's\nother'],
  ['the text last read, where none did', 's\nother', 's', ['s\nwrong words'], 's', 's\nother'],
  ['an older text, where the one stored is not told', 's a', 's', ['s a b'], 's a b c', 's a b c'],
  [
    'a line break too',
    'Helo\nthere\nother',
    'Helo there',
    ['Helo\nthere'],
    'Helo there',
    'Helo there\nother',
  ],
])('is written from %s', (_, theirs, known, sent, body, want) => {
  expect(carryFrom(theirs, body, told(known, sent, body))).toBe(want)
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
    const got: string[] = carryFrom(theirs, body, told(known, tells, body)).match(/[kwo]\d+/g) ?? []
    const wanted = [...(body.match(/w\d+/g) ?? []), ...(theirs.match(/o\d+/g) ?? [])]
    if (wanted.some((w) => !got.includes(w))) lost.push({ known, sent, tells, theirs, body })
  }
  expect([lost.length, lost.slice(0, 3)]).toEqual([0, []])
})

it('takes a line of another’s only where a text not stored is wholly in what is', () => {
  // All write the same few words, so one that never landed can look as if it had.
  const few = ['call', 'the', 'about', 'bank', 'party', 'Ann', 'loan', 'new']
  const taken: unknown[] = []
  for (let run = 1; run <= 6000; run++) {
    const rnd = dice(run)
    const line = () => Array.from({ length: 1 + rnd(5) }, () => few[rnd(few.length)]!).join(' ')
    const known = Array.from({ length: 1 + rnd(2) }, line).join('\n')
    let text = known
    const edit = () => {
      const lines = text.split('\n')
      if (rnd(3) === 0 && lines.length > 1) lines.splice(1 + rnd(lines.length - 1), 1)
      else lines.push(line())
      return (text = lines.join('\n'))
    }
    const sent = Array.from({ length: 1 + rnd(3) }, edit)
    // Which of the texts is stored; most often the one last read.
    const had = [known, ...sent]
    const stored = rnd(2) ? 0 : 1 + rnd(sent.length)
    const others = Array.from({ length: 1 + rnd(2) }, line)
    const theirs = [had[stored]!, ...others].join('\n')
    const body = edit()
    const isAllThere = (got: string) => {
      const lines = got.split('\n')
      return others.every((o) => lines.includes(o) && lines.splice(lines.indexOf(o), 1))
    }
    // Where the merge keeps them from the true base, only another text wholly there can mislead.
    const isMisleading = had.some((t, i) => {
      const there = theirs.split(/\s+/)
      return (
        i !== stored &&
        t.split(/\s+/).every((w) => there.includes(w) && there.splice(there.indexOf(w), 1))
      )
    })
    if (isMisleading || !isAllThere(carry(theirs, had[stored]!, body))) continue
    if (!isAllThere(carryFrom(theirs, body, told(known, sent, body))))
      taken.push({ known, sent, stored, theirs, body })
  }
  expect([taken.length, taken.slice(0, 3)]).toEqual([0, []])
})
