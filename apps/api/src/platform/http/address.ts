import { isIP } from 'node:net'
import type { FastifyRequest } from 'fastify'

/** An IPv6 address in the one way that a URL writes it. */
const canonical = (address: string) => new URL(`http://[${address}]/`).hostname.slice(1, -1)

/**
 * An IPv4 address inside an IPv6 one, as a socket that takes both kinds writes it, is that IPv4
 * address; any other stays as it is.
 */
function plain(address: string): string {
  if (isIP(address) !== 6 || address.includes('%')) return address
  const inside = /^::ffff:([\da-f]{1,4}):([\da-f]{1,4})$/.exec(canonical(address))
  if (!inside) return address
  return inside
    .slice(1)
    .map((group) => parseInt(group, 16))
    .flatMap((n) => [n >> 8, n & 255])
    .join('.')
}

/**
 * The address that Cloudflare says a request came from, or null. Anybody can write that header, so
 * it counts only beside a valid token of Cloudflare Access. The token proves who sends, not which
 * way: somebody with one who reaches the server's port past Cloudflare can still write any address,
 * so only cloudflared may reach that port.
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
  const [before = '', after] = canonical(address).split('::')
  const groups = (part = '') => (part === '' ? [] : part.split(':'))
  const [first, last] = [groups(before), groups(after)]
  const zeros = Array<string>(8 - first.length - last.length).fill('0')
  return `${[...first, ...zeros, ...last].slice(0, 4).join(':')}::/64`
}

/** Whom a limit counts a request for; null without a proven address, when all senders are one. */
export function senderKey(req: FastifyRequest): string | null {
  const address = provenAddress(req)
  return address && `sender:${isIP(address) === 6 ? networkOf(address) : address}`
}
