import type { FastifyRequest } from 'fastify'
import { describe, expect, it } from 'vitest'
import { addressOf, senderKey } from './address'

const from = (header: string | string[] | undefined, isProven = true, ip = '172.18.0.1') =>
  ({
    ip,
    accessProven: isProven,
    headers: header === undefined ? {} : { 'cf-connecting-ip': header },
  }) as unknown as FastifyRequest

describe('the address of a request', () => {
  it.each(['203.0.113.9', '2001:db8:4f1a:22:9c0e:5d11:7ab3:61f4', '2001:db8::1'])(
    'is %s, as Cloudflare says it, once a token proves that it came from there',
    (address) => {
      expect(addressOf(from(address))).toBe(address)
      expect(addressOf(from(address, false))).toBe('172.18.0.1')
    },
  )

  it.each([
    ['none', undefined],
    ['an empty one', ''],
    ['two in one', '203.0.113.9, 203.0.113.10'],
    ['two headers', ['203.0.113.9', '203.0.113.10']],
    ['one with a port', '203.0.113.9:443'],
    ['one in brackets', '[2001:db8::1]'],
    ['one with a zone', 'fe80::1%eth0'],
    ['a range', '203.0.113.0/24'],
    ['a short one', '203.0.113'],
    ['words', '<b>here</b>'],
  ])('is that of the connection when the header holds %s', (_, header) => {
    expect(addressOf(from(header))).toBe('172.18.0.1')
    expect(senderKey(from(header))).toBeNull()
  })

  it('is an IPv4 address without the IPv6 one around it', () => {
    expect(addressOf(from(undefined, false, '::ffff:127.0.0.1'))).toBe('127.0.0.1')
    for (const same of ['::ffff:203.0.113.9', '::FFFF:cb00:7109', '0:0:0:0:0:ffff:cb00:7109']) {
      expect(addressOf(from(same)), same).toBe('203.0.113.9')
      expect(senderKey(from(same)), same).toBe(senderKey(from('203.0.113.9')))
    }
    expect(addressOf(from(undefined, false, '::ffff:7f00:1'))).toBe('127.0.0.1')
    expect(addressOf(from(undefined, false, 'fe80::1%eth0'))).toBe('fe80::1%eth0')
  })
})

describe('the sender that a limit counts', () => {
  const key = (address: string) => senderKey(from(address))

  it('is nobody in particular without a proof', () => {
    expect(senderKey(from('203.0.113.9', false))).toBeNull()
  })

  it('is one IPv4 address', () => {
    expect(key('203.0.113.9')).not.toBe(key('203.0.113.10'))
  })

  it('is a whole /64 of IPv6, which one connection has to choose from', () => {
    const one = key('2001:db8:4f1a:22:9c0e:5d11:7ab3:61f4')
    for (const same of ['2001:db8:4f1a:22::1', '2001:0DB8:4F1A:0022::', '2001:db8:4f1a:22:0:0:0:9'])
      expect(key(same), same).toBe(one)
    expect(key('2001:db8:4f1a:23::1')).not.toBe(one)
    expect(key('2001:db8::1')).toBe(key('2001:db8:0:0:5::'))
    expect(key('2001:db8::1')).not.toBe(key('2001:db8:0:1::1'))
    expect(key('::1')).toBe(key('::2'))
  })
})
