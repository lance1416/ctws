import type { FastifyRequest } from 'fastify'

/**
 * The network address a request came from: that of the connection itself. Anybody can write a
 * header that names another (`x-forwarded-for`, `cf-connecting-ip`), so none is read here, and
 * behind a tunnel or a proxy this is the address of that. This is the one place to change once
 * something proves who wrote such a header.
 */
export function addressOf(req: FastifyRequest): string | null {
  const address = req.ip as string | undefined
  // A socket that takes both kinds writes an IPv4 address inside an IPv6 one.
  return address?.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '') || null
}
