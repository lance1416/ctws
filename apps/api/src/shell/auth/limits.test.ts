import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import type { FastifyRequest } from 'fastify'
import { describe, expect, it } from 'vitest'
import { byWhatIsNamed } from './limits'

const key = (body: unknown) => byWhatIsNamed({ body, ip: '127.0.0.1' } as FastifyRequest)

describe('the key that an attempt is counted by', () => {
  it('is one for an address, in any case or spacing, and another for each other', () => {
    expect(key({ email: '  Ada@Example.com ' })).toBe(key({ email: 'ada@example.com' }))
    expect(key({ email: 'bo@example.com' })).not.toBe(key({ email: 'ada@example.com' }))
    expect(key({ token: 'ada@example.com' })).not.toBe(key({ email: 'ada@example.com' }))
  })

  it.each(['email', 'token'])('is as short for an endless %s', (field) => {
    const long = 'a'.repeat(1_000_000)
    expect(key({ [field]: long })).toHaveLength(key({ [field]: 'a' }).length)
    expect(key({ [field]: `${long}b` })).not.toBe(key({ [field]: `${long}c` }))
  })

  it('keeps nothing of the text in memory', () => {
    setFlagsFromString('--expose-gc')
    const clean = runInNewContext('gc') as () => void
    const used = () => {
      clean()
      return process.memoryUsage().heapUsed
    }
    const before = used()
    // Parsed, as each is from its own request: 40 MB of text in all.
    const keys = Array.from({ length: 200 }, (_, n) =>
      key(JSON.parse(`{"email":"${String(n).padEnd(200_000, 'é')}"}`)),
    )
    expect(used() - before).toBeLessThan(5_000_000)
    expect(new Set(keys).size).toBe(200)
  })
})
