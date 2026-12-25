/** A run of code, its backticks matched; a character kept from being a mark. */
const CODE = /(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g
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
 * gone, a mention its `@words`. The outline lists them and loads no Markdown parser for it.
 */
export function headingWords(source: string): string {
  const held: string[] = []
  const hold = (text: string) => `\uE000${held.push(text) - 1}\uE001`
  let text = source
    // Code first: nothing in it is a mark.
    .replace(CODE, (_, _ticks, code: string) => hold(code.trim()))
    .replace(ESCAPED, (_, character: string) => hold(character))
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
    .replace(/\s+/g, ' ')
    .trim()
}
