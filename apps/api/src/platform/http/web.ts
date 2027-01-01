import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import fastifyStatic from '@fastify/static'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { pagePolicy } from './headers'
import { plainProblem, sendProblem } from './problem'

/** Where the page's share tags put the deploy's own origin, which the build cannot know. */
const ORIGIN_MARK = '%CTWS_PUBLIC_ORIGIN%'

/**
 * A tag that has no address of its own but belongs with one (the size of the image, the card
 * style) carries the mark as `data-with`, so it goes when the address does. The attribute is only
 * that: with an origin known it is dropped, not filled in.
 */
const DATA_WITH = ` data-with="${ORIGIN_MARK}"`

/**
 * The SPA shell as this deploy sends it: the origin written in where the build left its mark.
 * With no origin known, a tag that needs one is left out whole rather than sent with a relative
 * address that link previews would not read.
 */
function shellFor(html: string, publicOrigin: string | undefined): string {
  if (publicOrigin) return html.replaceAll(DATA_WITH, '').replaceAll(ORIGIN_MARK, publicOrigin)
  return html.replace(/[ \t]*<meta\b[^>]*%CTWS_PUBLIC_ORIGIN%[^>]*>[ \t]*\r?\n?/g, '')
}

/**
 * Serves the built web app, if there is one, after the API routes so they win. A page asked for
 * outside `/api/` gets the SPA shell; everything else that misses is a 404. The
 * shell is read once and sent as this deploy's, wherever it is asked for.
 */
export async function serveWeb(
  app: FastifyInstance,
  webDist: string | undefined,
  publicOrigin: string | undefined,
): Promise<void> {
  const root = webDist && existsSync(webDist) ? resolve(webDist) : undefined
  const index = root ? join(root, 'index.html') : undefined
  const shell =
    index && existsSync(index) ? shellFor(readFileSync(index, 'utf8'), publicOrigin) : undefined
  // `no-cache` makes the browser ask every time; the tag lets the answer be a bodiless 304.
  const etag =
    shell === undefined ? '' : `"${createHash('sha1').update(shell).digest('base64url')}"`
  const policy = shell === undefined ? '' : pagePolicy(shell)
  const sendShell = (req: FastifyRequest, reply: FastifyReply) => {
    reply
      .header('cache-control', 'no-cache')
      .header('etag', etag)
      .header('content-security-policy', policy)
    if (req.headers['if-none-match'] === etag) return reply.code(304).send()
    return reply.type('text/html; charset=utf-8').send(shell)
  }

  if (root) {
    await app.register(fastifyStatic, {
      root,
      // The shell is never sent as the file on disk: it is always the one with the origin in.
      index: false,
      // Hashed `/assets/*` can never change, so a year and immutable. The rest is `no-cache`, so
      // a deploy is picked up at once.
      cacheControl: false,
      setHeaders(reply, path) {
        const hashed = /[/\\]assets[/\\]/.test(path)
        reply.header('cache-control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache')
      },
    })
    if (shell !== undefined) {
      for (const url of ['/', '/index.html']) {
        app.get(url, { schema: { hide: true } }, sendShell)
      }
    }
  }

  app.setNotFoundHandler((req, reply) => {
    if (shell !== undefined && asksForPage(req)) return sendShell(req, reply)
    return sendProblem(reply, plainProblem(404))
  })
}

/**
 * Whether a miss is a page of the app being asked for. A browser says it takes HTML; a monitor
 * that only asks whether a page is up says it takes anything, and its address names no file.
 */
function asksForPage(req: FastifyRequest): boolean {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false
  const path = req.url.split('?', 1)[0]!
  if (path.startsWith('/api/')) return false
  const accept = req.headers.accept ?? '*/*'
  if (accept.includes('text/html')) return true
  return accept.includes('*/*') && !path.startsWith('/assets/') && !/\.[^/]*$/.test(path)
}
