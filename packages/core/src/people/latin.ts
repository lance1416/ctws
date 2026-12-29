/** The letters that no decomposition takes back to A to Z. */
const PLAIN: Record<string, string> = {
  Ø: 'O',
  ø: 'O',
  Œ: 'O',
  œ: 'O',
  Ł: 'L',
  ł: 'L',
  Đ: 'D',
  đ: 'D',
  Ð: 'D',
  ð: 'D',
  Æ: 'A',
  æ: 'A',
  ß: 'S',
  ẞ: 'S',
  Þ: 'T',
  þ: 'T',
  Ħ: 'H',
  ħ: 'H',
}

/**
 * The letter, A to Z, a word that starts with `text` is filed under: its Latin initial without
 * accent, stroke or width ("Ä", "Ø" and "Ａ"), or null for a digit or another script.
 */
export function latinInitial(text: string): string | null {
  const first = [...text][0] ?? ''
  const plain = (PLAIN[first] ?? first.normalize('NFKD').charAt(0)).toUpperCase()
  return /^[A-Z]$/.test(plain) ? plain : null
}
