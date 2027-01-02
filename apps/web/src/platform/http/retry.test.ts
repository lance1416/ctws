import { describe, expect, it } from 'vitest'
import { AccessEndedError } from './access'
import { ApiError, OutdatedPageError } from './api'
import { NoAnswerError } from './online'
import { mayHaveLanded, refusalText, retryOnce } from './retry'

describe('retryOnce', () => {
  it.each([
    ['no answer at all', new NoAnswerError()],
    ['a server error', new ApiError(502, 'Bad Gateway')],
    ['a rate limit', new ApiError(429, 'Too Many Requests')],
  ])('asks again once after %s', (_, error) => {
    expect(retryOnce(0, error)).toBe(true)
    expect(retryOnce(1, error)).toBe(false)
  })

  it.each([
    ['a missing thing', new ApiError(404, 'Not Found')],
    ['a signed-out session', new ApiError(401, 'Unauthorized')],
    ['the sign-in in front of the server', new AccessEndedError()],
    ['a refused input', new ApiError(400, 'Bad Request')],
    ['an answer this page cannot read', new OutdatedPageError(false)],
  ])('does not ask again after %s', (_, error) => {
    expect(retryOnce(0, error)).toBe(false)
  })
})

describe('refusalText', () => {
  it('says the server’s reason for a refusal, and nothing where trying again may work', () => {
    expect(refusalText(new ApiError(422, 'Unprocessable', 'A parent cannot repeat'))).toBe(
      'A parent cannot repeat',
    )
    expect(refusalText(new ApiError(409, 'Conflict'))).toBe('Conflict')
    expect(refusalText(new ApiError(503, 'HTTP 503'))).toBeNull()
    expect(refusalText(new ApiError(429, 'Too Many Requests'))).toBeNull()
    expect(refusalText(new NoAnswerError())).toBeNull()
    expect(refusalText(new AccessEndedError())).toBeNull()
  })

  it('says a write that went through on an outdated page is not to be sent again', () => {
    const outdated = new OutdatedPageError(true)
    expect(refusalText(outdated)).toBe(outdated.message)
  })
})

describe('mayHaveLanded', () => {
  it.each([
    ['a refusal', new ApiError(409, ''), false],
    ['a request stopped in front of the server', new AccessEndedError(), false],
    ['a request that came too slowly', new ApiError(408, ''), true],
    ['a server that failed', new ApiError(500, ''), true],
    ['a proxy that waited too long', new ApiError(524, ''), true],
    ['an answer this page cannot read', new OutdatedPageError(true), true],
    ['no answer', new NoAnswerError(), true],
  ])('%s: whether it may have been done', (_, error, may) => {
    expect(mayHaveLanded(error)).toBe(may)
  })

  it('was not sent at all without a connection', () => {
    expect(mayHaveLanded(new NoAnswerError(), true)).toBe(false)
    expect(mayHaveLanded(new ApiError(502, ''), true)).toBe(true)
    expect(mayHaveLanded(new OutdatedPageError(true), true)).toBe(true)
  })
})
