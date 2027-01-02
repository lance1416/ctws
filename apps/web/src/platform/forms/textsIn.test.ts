import { expect, it } from 'vitest'
import { textsIn } from './textsIn'

const ID = '0190a7c2-6f00-7000-8000-00000000000a'

it.each<[string, unknown, unknown, string[]]>([
  ['a text', 'Find the lamp', 'Find', ['Find the lamp']],
  ['the same text', 'Find', 'Find', []],
  ['an emptied one', '', 'Find', []],
  ['a day and an id', { at: '2027-01-12', a: ID }, null, []],
  ['a colour, with the initials', { color: 'pink', initials: 'DC' }, { initials: 'TD' }, ['DC']],
  ['none of what is taken out of a list', { item: { name: 'Yan' }, isGone: true }, null, []],
  ['a colour alone', { color: 'pink', initials: 'DC' }, { color: 'teal', initials: 'DC' }, []],
  ['one of a list', [{ id: ID, name: 'Ying' }, { name: 'Yan' }], [{ name: 'Ying' }], ['Yan']],
])('finds %s', (_, value, was, texts) => {
  expect(textsIn(value, was)).toEqual(texts)
})
