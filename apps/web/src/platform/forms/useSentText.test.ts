import { beforeEach, expect, it } from 'vitest'
import { forgetDrafts } from '../ui/drafts'
import { unsavedText } from '../ui/unsavedText'
import { holdSent, sentTextEnded } from './useSentText'

beforeEach(() => forgetDrafts())

it('holds a name until it is saved', () => {
  const one = holdSent('stages', 'Under water')
  expect(unsavedText()).toBe('Under water')
  sentTextEnded(one, true)
  expect(unsavedText()).toBe('')
})

it('holds one that is refused until the list is changed again, and one that waits its turn', () => {
  const one = holdSent('stages', 'Under water')
  const two = holdSent('stages', 'Ashore')
  sentTextEnded(one, false)
  expect(unsavedText()).toBe('Under water\n\nAshore')
  holdSent('circles', null)
  expect(unsavedText()).toBe('Under water\n\nAshore')
  holdSent('stages', null)
  expect(unsavedText()).toBe('Ashore')
  sentTextEnded(two, true)
  expect(unsavedText()).toBe('')
})
