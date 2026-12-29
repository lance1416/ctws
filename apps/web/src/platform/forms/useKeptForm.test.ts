import { describe, expect, it } from 'vitest'
import { ApiError, OutdatedPageError, UNREACHABLE } from '../http/api'
import { NoAnswerError } from '../http/online'
import { formError } from './useKeptForm'

describe('why a form was not saved', () => {
  const again = 'Couldn’t save. Try again.'

  it('says that the server cannot be reached, by the browser or by a proxy before it', () => {
    expect(formError(new NoAnswerError())).toBe(UNREACHABLE)
    expect(formError(new ApiError(502, UNREACHABLE))).toBe(UNREACHABLE)
    expect(formError(new ApiError(503, 'Service Unavailable', UNREACHABLE))).toBe(UNREACHABLE)
  })

  it('says what the server says of it, whatever the status', () => {
    expect(formError(new ApiError(422, 'Unprocessable', 'That name is taken'))).toBe(
      'That name is taken',
    )
    expect(formError(new ApiError(500, 'Internal Server Error', 'No room left'))).toBe(
      'No room left',
    )
    expect(formError(new OutdatedPageError(true))).toMatch(/^Saved, but/)
  })

  it('shows no words that are not for the person', () => {
    expect(formError(new ApiError(500, 'Internal Server Error'))).toBe(again)
    expect(formError(new TypeError('x is undefined'))).toBe(again)
    expect(formError(null)).toBeNull()
  })
})
