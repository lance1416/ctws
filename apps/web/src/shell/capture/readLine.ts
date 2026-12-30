import { REPEAT_UNITS, WEEKDAY_CODES, type ProjectId, type Repeat } from '@ctws/contracts'
import { addDays, firstRepeatDay, parseDay } from '@ctws/core'

/** What a part of the line was read as. */
type Reading =
  | { kind: 'plan'; day: string }
  | { kind: 'due'; day: string; time: string | null }
  | { kind: 'repeat'; repeat: Repeat }
  | { kind: 'project'; projectId: ProjectId; name: string }

/** A part of the line that was read, where it is in the line, and what it says. */
export type Part = Reading & { from: number; to: number; key: string }

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const FREQ_OF = new Map([
  ['day', 'DAILY'],
  ['week', 'WEEKLY'],
  ['month', 'MONTHLY'],
  ['year', 'YEARLY'],
])

const WEEKDAY =
  '(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)'
const MONTH =
  '(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)'
const ORD = '(?:st|nd|rd|th)?'
/** A day as it can be written: the words, a weekday, a month and day either way round, or ISO. */
const DAY = `(?:today|tomorrow|next week|(?:(?:next|this) )?${WEEKDAY}|${MONTH} \\d{1,2}${ORD}(?: \\d{4})?|\\d{1,2}${ORD} ${MONTH}(?: \\d{4})?|\\d{4}-\\d{2}-\\d{2})`
const TIME = '(\\d{1,2})(?::(\\d{2}))? ?(am|pm)|(\\d{1,2}):(\\d{2})'

/** Where a word ends, so "mon" is not read out of "month". */
const END = '(?![\\p{L}\\p{N}])'
/** The small word a day hangs on, which goes with it: "on Saturday", "until the 3 Jan". */
const HUNG = '(?:(on|from|until|till|before|after|since|for|of|at|to) (?:the )?)?'
const PLAN = new RegExp(`${HUNG}(${DAY})${END}`, 'iuy')
const DUE = new RegExp(`(?:due(?: on| by)?|by) (?:the )?(${DAY})(?: at (?:${TIME}))?${END}`, 'iuy')
const EVERY = new RegExp(
  `(?:on )?every (?:(other) )?(${WEEKDAY})s?${END}` +
    `|(?:on )?every (?:(\\d{1,2}) )?(day|week|month|year)s?(?: on the (\\d{1,2})${ORD}| on the (last) day)?( after done)?${END}`,
  'iuy',
)

/**
 * Where a word ends: nothing more of it, joined on or not, so "today’s", "Mon-Fri" and "Sun/Moon"
 * are words of their own. "Monday.com" has a word "Monday".
 */
const edge = (line: string, at: number) =>
  !/^(?:[\p{L}\p{N}]|[-–’'/@_][\p{L}\p{N}])/u.test(line.slice(at, at + 2))

/** Where a word starts: after nothing that it would be a part of. */
const starts = (line: string, at: number) =>
  !/(?:[\p{L}\p{N}#]|[\p{L}\p{N}][-–’'/@_])$/u.test(line.slice(Math.max(0, at - 2), at))

/** An address, which is one word whatever is in it. */
const ADDRESS = /(?:https?:\/\/|www\.)\S+/iuy

/** What may follow a day that ends its phrase: nothing, a mark, a time, or a word that begins another. */
const TIME_AFTER = '\\d{1,2}(?::\\d{2}| ?[ap]m)'
const PHRASE_ENDS = new RegExp(
  `^\\s*(?:$|[^\\p{L}\\p{N}\\s]|(?:at|in|with|and|or|to|until|till|for|by|from|on|if|${TIME_AFTER})${END})`,
  'iu',
)
const LINE_ENDS = new RegExp(`^\\s*(?:$|[^\\p{L}\\p{N}\\s]|(?:at )?${TIME_AFTER}${END})`, 'iu')
/** Words before a weekday that make it another day, or part of a name: "last Friday", "the Sunday paper". */
const NAMES_IT =
  /(?<![\p{L}\p{N}])(?:the|an?|my|our|your|last|past|black|good|easter|ash|palm|shrove|cyber)\s+$/iu
/** Before "sat", "sun" or "wed", a sentence that uses the word itself. */
const USES_IT =
  /(?<![\p{L}\p{N}])(?:in|of|some|more|no|full|i|you|he|she|it|we|they|who|that)\s+$/iu
/** After "March 10", a measure: it is walked, not planned. */
const MEASURE =
  /^\s*(?:k|km|kms|mi|miles?|kilomet\w+|met(?:re|er)s?|steps?|people|times)(?![\p{L}\p{N}])/iu

/** Whether the words from `from` to `to` name a day there, not a thing that only looks like one. */
function namesDay(line: string, from: number, to: number): boolean {
  const said = line.slice(from, to)
  const [before, after] = [line.slice(0, from), line.slice(to)]
  if (/\d$/.test(said) && MEASURE.test(after)) return false
  if (!new RegExp(`^${WEEKDAY}$`, 'iu').test(said)) return true
  if (NAMES_IT.test(before)) return false
  // "Sat" within a line is Saturday; "sat", or the first word of one, may be the verb.
  const mayBeWord = /^(?:sat|sun|wed)$/i.test(said) && (/^[a-z]/.test(said) || before.trim() === '')
  return !mayBeWord || (LINE_ENDS.test(after) && !USES_IT.test(before))
}

/** The day a written day stands for; a weekday is the first one after today. */
function dayOf(said: string, today: string): string | null {
  const word = said.toLowerCase().replace(/^this /, '')
  const weekday = WEEKDAYS.findIndex((w) => w === word || w.slice(0, 3) === word)
  if (weekday !== -1) {
    const now = new Date(`${today}T00:00:00Z`).getUTCDay()
    return addDays(today, (weekday - now + 7) % 7 || 7)
  }
  return parseDay(said, today, 'coming')
}

/** "4pm", "4:30 pm", "16:00" as `HH:MM`; null for a time no clock shows. */
function timeOf(m: RegExpExecArray, at: number): string | null {
  const [h12, m12, half, h24, m24] = m.slice(at, at + 5)
  let hours: number
  let minutes: number
  if (half) {
    hours = Number(h12)
    minutes = Number(m12 ?? '0')
    if (hours < 1 || hours > 12) return null
    hours = (hours % 12) + (half.toLowerCase() === 'pm' ? 12 : 0)
  } else {
    hours = Number(h24)
    minutes = Number(m24)
    if (hours > 23) return null
  }
  if (minutes > 59) return null
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

function repeatOf(m: RegExpExecArray): Repeat | null {
  const [, other, weekday, count, unit, monthDay, last, afterDone] = m
  if (weekday) {
    const code =
      WEEKDAY_CODES[WEEKDAYS.findIndex((w) => w.startsWith(weekday.toLowerCase().slice(0, 3)))]
    return { kind: 'rule', rule: `FREQ=WEEKLY;${other ? 'INTERVAL=2;' : ''}BYDAY=${code}` }
  }
  const every = Number(count ?? '1')
  if (every < 1) return null
  const u = unit!.toLowerCase()
  if (afterDone) {
    const after = REPEAT_UNITS.find((x) => x === u)
    return after && !monthDay && !last ? { kind: 'after', every, unit: after } : null
  }
  const freq = FREQ_OF.get(u)
  const parts = [`FREQ=${freq}`]
  if (every > 1) parts.push(`INTERVAL=${every}`)
  if (monthDay || last) {
    if (u !== 'month') return null
    const d = last ? -1 : Number(monthDay)
    if (d !== -1 && (d < 1 || d > 31)) return null
    parts.push(`BYMONTHDAY=${d}`)
  }
  return { kind: 'rule', rule: parts.join(';') }
}

type Matched = { reading: Reading; length: number }

function matchAt(
  line: string,
  at: number,
  today: string,
  projects: readonly { id: ProjectId; name: string }[],
  datesToo: boolean,
): Matched | null {
  if (line[at] === '#') {
    // The longest name that fits, so "#Atlas North" is not read as "#Atlas".
    const named = projects
      .filter((p) => {
        const end = at + 1 + p.name.length
        return (
          p.name !== '' &&
          line.slice(at + 1, end).toLowerCase() === p.name.toLowerCase() &&
          edge(line, end)
        )
      })
      .sort((a, b) => b.name.length - a.name.length)[0]
    return named
      ? {
          reading: { kind: 'project', projectId: named.id, name: named.name },
          length: named.name.length + 1,
        }
      : null
  }
  if (!datesToo) return null
  const tries: [RegExp, (m: RegExpExecArray) => Reading | null][] = [
    [
      EVERY,
      (m) => {
        const repeat = repeatOf(m)
        return repeat && { kind: 'repeat', repeat }
      },
    ],
    [
      DUE,
      (m) => {
        const day = dayOf(m[1]!, today)
        if (!day) return null
        const timed = m[2] !== undefined || m[5] !== undefined
        const time = timed ? timeOf(m, 2) : null
        return timed && !time ? null : { kind: 'due', day, time }
      },
    ],
    [
      PLAN,
      (m) => {
        const [all, hung, said] = m
        const to = at + all.length
        // "Carry on tomorrow": before such a word "on" is another's.
        const isRelative = /^(?:today|tomorrow|next week)$/i.test(said!)
        if (hung && (hung.toLowerCase() === 'on' ? isRelative : !PHRASE_ENDS.test(line.slice(to))))
          return null
        if (!hung && !namesDay(line, at, to)) return null
        const day = dayOf(said!, today)
        return day ? { kind: 'plan', day } : null
      },
    ],
  ]
  for (const [re, read] of tries) {
    re.lastIndex = at
    const m = re.exec(line)
    if (!m || !edge(line, at + m[0].length)) continue
    const reading = read(m)
    if (reading) return { reading, length: m[0].length }
  }
  return null
}

/**
 * The parts of a captured line read as when it is planned, when it is due, how it repeats and
 * which project it goes in. Read left to right, each part a whole phrase; of two of a kind the
 * last counts and the first stays words. A part in `kept` (by its key) stays words. Only a task
 * takes days; a reading takes only its project. Nothing reads a clock: `today` is given.
 */
export function readLine(
  line: string,
  {
    today,
    projects,
    datesToo,
    kept = new Set(),
  }: {
    today: string
    projects: readonly { id: ProjectId; name: string }[]
    datesToo: boolean
    kept?: ReadonlySet<string>
  },
): Part[] {
  const found: Part[] = []
  let at = 0
  while (at < line.length) {
    ADDRESS.lastIndex = at
    const address = ADDRESS.exec(line)
    if (address) {
      at += address[0].length
      continue
    }
    const m = starts(line, at) ? matchAt(line, at, today, projects, datesToo) : null
    if (!m) {
      at += 1
      continue
    }
    const to = at + m.length
    const key = `${at}:${line.slice(at, to).toLowerCase()}`
    if (!kept.has(key)) found.push({ ...m.reading, from: at, to, key })
    at = to
  }
  return found.filter((p, i) => !found.slice(i + 1).some((later) => later.kind === p.kind))
}

/** The line without the parts read from it, on one line, its spaces closed up. */
export function titleOf(line: string, parts: readonly Part[]): string {
  let rest = ''
  let at = 0
  for (const p of [...parts].sort((a, b) => a.from - b.from)) {
    rest += `${line.slice(at, p.from)} `
    at = p.to
  }
  rest += line.slice(at)
  return rest
    .replace(/\s*\n\s*/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

/** What a captured line says about its dates, once read: its plan, deadline and repeat. */
export function datesOf(
  parts: readonly Part[],
  today: string,
): {
  plan: string | null
  due: { day: string; time: string | null } | null
  repeat: Repeat | null
} {
  const plan = ofKind(parts, 'plan')
  const due = ofKind(parts, 'due')
  const repeat = ofKind(parts, 'repeat')?.repeat ?? null
  // A repeat with no day of its own starts on its rule's first day, today if today is one.
  const first = repeat && !plan && !due ? firstRepeatDay(repeat, today) : null
  return {
    plan: plan?.day ?? first,
    due: due ? { day: due.day, time: due.time } : null,
    repeat,
  }
}

/** The part of this kind, if one was read. */
export const ofKind = <K extends Part['kind']>(parts: readonly Part[], kind: K) =>
  parts.find((p): p is Extract<Part, { kind: K }> => p.kind === kind)
