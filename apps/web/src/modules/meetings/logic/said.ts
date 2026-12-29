import { linkWords } from '@ctws/core'

/** What a note says, as words: its headings' lines go, and the marks of lists, checks and stress. */
export const said = (body: string): string =>
  linkWords(
    body
      .replace(/^#+\s.*$/gm, '')
      .replace(/^\s*(?:>\s*)*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/gm, '')
      .replace(/(\*\*|~~|`)(?=\S)(.*?\S)\1/g, '$2')
      .replace(/(?<![\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, '$1')
      .replace(/(?<!\w)_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1'),
  ).trim()
