import { pinyin } from 'pinyin-pro'
import { CJK } from '../people/names'

/**
 * Where an organisation is filed: the letter, A to Z, or `#` for a digit or another script; and
 * what orders it within the letter. A Latin name is filed without its accent. A Chinese one goes by
 * the pinyin of the whole name, since a character is read as its word has it: 重庆 is chong, 重型
 * is zhong. It is not read as a surname, as a person's is. For the server: the dictionary is as
 * large as the web app.
 */
export function filing(name: string): { sortKey: string; sortName: string } {
  const text = name.trim()
  const chinese = CJK.test([...text][0] ?? '')
  const sortName = chinese
    ? pinyin(text, { toneType: 'none', type: 'array', nonZh: 'consecutive' })
        .map((said) => said.trim())
        .join(' ')
    : text
  const first = sortName.normalize('NFD').charAt(0).toUpperCase()
  return { sortKey: /^[A-Z]$/.test(first) ? first : '#', sortName }
}
