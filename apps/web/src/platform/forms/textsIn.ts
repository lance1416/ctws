/** An id or a day, held as words but never typed as a text. */
const NO_TEXT = /^([\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}|\d{4}-\d{2}-\d{2}.*)?$/
/** What is picked beside a text: which thing, of what kind, in what colour. */
const NO_TEXT_KEY = /^(id|kind|color|.*(Id|Key))$/

function leaves(value: unknown): string[] {
  if (typeof value === 'string') return NO_TEXT.test(value) ? [] : [value]
  if (typeof value !== 'object' || value === null) return []
  // An item of a list that is taken out of it: nothing of it is written.
  if ('isGone' in value && value.isGone === true) return []
  return Object.entries(value).flatMap(([key, v]) => (NO_TEXT_KEY.test(key) ? [] : leaves(v)))
}

/** The texts in a value that were not in it before, for somebody to copy. */
export function textsIn(value: unknown, was: unknown): string[] {
  const before = new Set(leaves(was))
  return leaves(value).filter((text) => !before.has(text))
}
