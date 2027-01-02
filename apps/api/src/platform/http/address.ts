import { isIP } from 'node:net'
import type { FastifyRequest } from 'fastify'

/** A socket that takes both kinds writes an IPv4 address inside an IPv6 one. */
const plain = (address: string) => address.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '')

/**
 * The address that Cloudflare says a request came from, or null. Anybody can write that header, so
 * it counts only on a request that a token of Cloudflare Access proves to have come through there.
 */
function provenAddress(req: FastifyRequest): string | null {
  const said = req.headers['cf-connecting-ip']
  if (!req.accessProven || typeof said !== 'string') return null
  // `isIP` takes a zone behind the address, whose name can be any text.
  return isIP(said) && !said.includes('%') ? plain(said) : null
}

/**
 * The network address a request came from. Without a proven one it is that of the connection, which
 * behind a tunnel or a proxy is the address of that.
 */
export const addressOf = (req: FastifyRequest): string | null =>
  provenAddress(req) ?? (plain((req.ip as string | undefined) ?? '') || null)

/** The first half of an IPv6 address: a connection has all addresses of the second half. */
function networkOf(address: string): string {
  // A URL writes each address in one way only.
  const [before = '', after] = new URL(`http://[${address}]/`).hostname.slice(1, -1).split('::')
  const groups = (part = '') => (part === '' ? [] : part.split(':'))
  const [first, last] = [groups(before), groups(after)]
  const zeros = Array<string>(8 - first.length - last.length).fill('0')
  return `${[...first, ...zeros, ...last].slice(0, 4).join(':')}::/64`
}

/**
 * Whom a limit counts a request for. Without a proven address all senders are one: nobody can
 * choose a counter of his own.
 */
export function senderKey(req: FastifyRequest): string {
  const address = provenAddress(req)
  if (address === null) return 'sender:any'
  return `sender:${isIP(address) === 6 ? networkOf(address) : address}`
}
