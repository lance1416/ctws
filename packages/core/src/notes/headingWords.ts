import { TURNING } from '@ctws/contracts'

/** A run of code, its backticks matched, the first with no `\` before it. */
const CODE = /(?=`)(?<!`|(?<!\\)(?:\\\\)*\\)(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g
/** A formula in the line, `$…$`: what it is written with, less its marks. */
const MATH = /(?<![$\\])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\$)/g
/** Where a footnote is called: a figure above the line, and no word. */
const FOOTNOTE = /\[\^[^\]\s]+\]/g
const ENTITY = /&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+));/gi
const NAMED_ENTITY: Partial<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  copy: '©',
  reg: '®',
  trade: '™',
  deg: '°',
  euro: '€',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  middot: '·',
  times: '×',
  larr: '←',
  rarr: '→',
}
const entity = (as: string, decimal?: string, hex?: string, name?: string) => {
  if (name) return NAMED_ENTITY[name] ?? as
  const code = decimal ? Number(decimal) : parseInt(hex!, 16)
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : as
}
const ESCAPED = /\\([!-/:-@[-`{-~])/g

/** `[words](address "title")`, a picture's too; its address may hold one pair of brackets. */
const LINK = /!?\[((?:[^[\]]|\[[^[\]]*\])*)\]\((?:<[^<>]*>|(?:[^()]|\([^()]*\))*)\)/g
/** `[words][name]`, the address given elsewhere. */
const NAMED = /!?\[([^[\]]+)\]\[[^[\]]*\]/g
const ADDRESS = /<([a-z][a-z0-9+.-]*:[^\s<>]*|[^\s<>@]+@[^\s<>]+)>/gi

/**
 * Marks round words: `*` and `~~` anywhere, `_` only where a word starts and ends. Each stops at
 * the next one that opens, so marks never closed are not each read on to the line's end.
 */
const ROUND = [
  /(\*{1,3})(?=\S)((?:(?!\*).)*?\S)\1/g,
  /(~~?)(?=\S)((?:(?!~).)*?\S)\1/g,
  /(?<![\p{L}\p{N}_])(_{1,3})(?=\S)((?:(?!_{2}|(?<![\p{L}\p{N}_])_(?=\S)).)*?\S)\1(?![\p{L}\p{N}_])/gu,
]

/** Stands for a piece already read while the marks round it are taken off. */
const HELD = /\uE000(\d+)\uE001/g

/**
 * A heading's words as they read, on one line of text: the marks of bold, italic, code and links
 * gone, a mention its `@words`, and no sign that turns round the writing beside it. The outline
 * lists them and loads no Markdown parser for it.
 */
export function headingWords(source: string): string {
  const held: string[] = []
  const hold = (text: string) => `\uE000${held.push(text) - 1}\uE001`
  let text = source
    // Code first: nothing in it is a mark.
    .replace(CODE, (_, _ticks, code: string) => hold(code.trim()))
    .replace(MATH, (_, formula: string) => hold(formula))
    .replace(ESCAPED, (_, character: string) => hold(character))
    .replace(FOOTNOTE, '')
    .replace(ENTITY, (as: string, ...is: string[]) => hold(entity(as, is[0], is[1], is[2])))
    .replace(ADDRESS, (_, address: string) => hold(address))
    .replace(LINK, '$1')
    .replace(NAMED, '$1')
    .replace(/<br\s*\/?>/gi, ' ')
  // From the inside out: `**bold *and* italic**`.
  for (let was = ''; was !== text;) {
    was = text
    for (const mark of ROUND) text = text.replace(mark, '$2')
  }
  return text
    .replace(HELD, (_, n: string) => held[Number(n)]!)
    .replace(TURNING, '')
    .replace(/\s+/g, ' ')
    .trim()
}
