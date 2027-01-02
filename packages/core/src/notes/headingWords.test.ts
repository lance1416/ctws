import { expect, it } from 'vitest'
import { headingWords } from './headingWords'

it('leaves out what would turn round the words beside it, written as it is or by its number', () => {
  expect(headingWords('Plan \u202efdp &#8238;exe `\u2067x`')).toBe('Plan fdp exe x')
  expect(headingWords('خطة\u200f 1')).toBe('خطة\u200f 1')
})
