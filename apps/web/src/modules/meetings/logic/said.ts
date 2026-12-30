import { linkWords, untagged } from '@ctws/core'

const ITEM = /^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+/

/** A comma after a list's item that another follows: read as one line, they stay apart. */
const commas = (body: string): string => {
  const lines = body.split(/\r?\n/).map(untagged)
  return lines
    .map((line, i) => {
      const next = lines.slice(i + 1).find((l) => l.trim() !== '')
      return ITEM.test(line) && next && ITEM.test(next) && !/[.,;:!?。，、；：！？]\s*$/.test(line)
        ? `${line.trimEnd()},`
        : line
    })
    .join('\n')
}

/** What a note says, as words: its headings' lines go, and the marks of lists, checks and stress. */
export const said = (body: string): string =>
  linkWords(
    commas(body)
      .replace(/^#+\s.*$/gm, '')
      .replace(/^\s*(?:>\s*)*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/gm, '')
      .replace(/(\*\*|~~|`)(?=\S)(.*?\S)\1/g, '$2')
      .replace(/(?<![\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, '$1')
      .replace(/(?<!\w)_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1'),
  ).trim()
