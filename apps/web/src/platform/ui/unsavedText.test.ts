import { afterEach, expect, it, vi } from 'vitest'
import { holdsText, isLineUnsaved, isTextUnsaved, unsavedText } from './unsavedText'

const off: (() => void)[] = []
const holds = (text: readonly string[] | null) => void off.push(holdsText(() => text))

/** The fields of the forms on the page. */
const fields = (...values: string[]) =>
  vi.stubGlobal('document', {
    querySelectorAll: () =>
      values.map((value) => ({ value, matches: () => false, closest: () => ({}) })),
  })

afterEach(() => {
  for (const stop of off.splice(0)) stop()
  vi.unstubAllGlobals()
})

it('has nothing where every part of the page is saved', () => {
  holds(null)
  expect(isTextUnsaved()).toBe(false)
  expect(unsavedText()).toBe('')
})

it('puts all that is unsaved together, each text once', () => {
  holds(['The bell', 'The lamp'])
  holds(null)
  holds(['The lamp', '  '])
  expect(isTextUnsaved()).toBe(true)
  expect(unsavedText()).toBe('The bell\n\nThe lamp')
})

it('reads a form’s text from its fields, and only where a form is not saved', () => {
  fields('Record the bell', '', 'At noon')
  expect(isLineUnsaved()).toBe(false)
  holds(['The lamp'])
  expect(unsavedText()).toBe('The lamp')
  expect(isLineUnsaved()).toBe(true)
  holds([])
  expect(unsavedText()).toBe('The lamp\n\nRecord the bell\n\nAt noon')
})

it('forgets what left the page', () => {
  holds(['The bell'])
  off.pop()!()
  expect(isTextUnsaved()).toBe(false)
})
