/** "1,240 people", "1 person". */
export const countWords = (n: number, one: string, many: string): string =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** What a search or a filter leaves of the whole list: "20 of 115 people". */
export const resultWords = (shown: number, total: number, one: string, many: string): string =>
  `${shown.toLocaleString('en-US')} of ${countWords(total, one, many)}`

/** The last row while the next page comes: "Loading 201 to 400 of 1,240". */
export function loadingWords(shown: number, total: number, page: number): string {
  const n = (value: number) => value.toLocaleString('en-US')
  return `Loading ${n(shown + 1)} to ${n(Math.min(shown + page, total))} of ${n(total)}`
}

/** The last row when it did not come. */
export const failedWords = (shown: number, total: number): string =>
  `Couldn’t load the rest. ${shown.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} shown`

/** Nothing left, by the words searched for or by the filters: "No person matches “xyz”." */
export const noneWords = (one: string, text: string, filtered: boolean): string =>
  text === ''
    ? `No ${one} matches these filters.`
    : `No ${one} matches “${text}”${filtered ? ' with these filters' : ''}.`
