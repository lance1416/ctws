// Stands in front of a server as Cloudflare Access does, for tests and for a look by hand: a browser
// without a session is sent to a sign-in on another host, and a request that says it is not a page
// gets 401.
//
//   node tools/access-edge/edge.mjs http://localhost:3000 [port]     Enter ends every session
import { randomUUID } from 'node:crypto'
import { createServer, request } from 'node:http'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const COOKIE = 'CF_Authorization'
/** Where the sign-in sends the browser back to, on the host that it signed in for. */
const AUTHORIZED = '/cdn-cgi/access/authorized'

const listen = (server, port = 0) =>
  new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, () => resolve(server.address().port))
  })

/** @type {import('./edge.d.mts').startEdge} */
export async function startEdge(target, { port = 0 } = {}) {
  const origin = new URL(target)
  let sessions = new Set()
  const edge = {
    answers: 401,
    isCloudflare: true,
    letsPagesPass: false,
    cutsUploads: false,
    passed: [],
    stopped: [],
    end: () => void (sessions = new Set()),
  }

  const signIn = createServer((req, res) => {
    const back = new URL(req.url, 'http://team').searchParams.get('redirect_url') ?? '/'
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(
      `<!doctype html><title>Access</title><h1>Sign in to the team</h1>
<form action="${edge.url}${AUTHORIZED}"><input type="hidden" name="to" value="${back.replace(/[&"<]/g, (c) => `&#${c.charCodeAt(0)};`)}"><button>Send me a code</button></form>`,
    )
  })

  const front = createServer((req, res) => {
    const mark = edge.isCloudflare ? { 'cf-ray': randomUUID().slice(0, 16) } : {}
    const { pathname, searchParams } = new URL(req.url, 'http://app')
    const cookie = (req.headers.cookie ?? '').match(/CF_Authorization=([^;]+)/)?.[1]
    if (pathname === AUTHORIZED) {
      const session = randomUUID()
      sessions.add(session)
      // The real cookie is Secure and SameSite=None, which a browser refuses over plain http.
      return res
        .writeHead(302, {
          ...mark,
          location: new URL(searchParams.get('to') ?? '/', 'http://app').pathname,
          'set-cookie': `${COOKIE}=${session}; Path=/; HttpOnly; SameSite=Lax`,
        })
        .end()
    }
    const seen = { method: req.method, path: req.url, mark: req.headers['x-requested-with'] }
    const isPage = !pathname.startsWith('/api/') && req.method === 'GET'
    if (!sessions.has(cookie) && !(edge.letsPagesPass && isPage)) {
      edge.stopped.push(seen)
      if (edge.cutsUploads && req.method === 'PUT') return req.socket.destroy()
      const isAsked = edge.answers === 401 && req.headers['x-requested-with'] === 'XMLHttpRequest'
      if (isAsked)
        return res.writeHead(401, { ...mark, 'content-type': 'text/html' }).end('Unauthorized')
      const to = `${edge.signInUrl}/cdn-cgi/access/login?redirect_url=${encodeURIComponent(req.url)}`
      return res.writeHead(302, { ...mark, location: to }).end()
    }
    edge.passed.push(seen)
    const on = request(
      {
        host: origin.hostname,
        port: origin.port || 80,
        method: req.method,
        path: req.url,
        headers: req.headers,
      },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, { ...answer.headers, ...mark })
        answer.pipe(res)
      },
    )
    on.on('error', () => (res.headersSent ? res.destroy() : res.writeHead(502, mark).end()))
    res.on('close', () => on.destroy())
    req.pipe(on)
  })

  // Another host for the browser, as the team's own domain is.
  edge.signInUrl = `http://127.0.0.1:${await listen(signIn)}`
  edge.url = `http://localhost:${await listen(front, port)}`
  edge.close = () => {
    for (const server of [front, signIn]) {
      server.closeAllConnections()
      server.close()
    }
  }
  return edge
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [target = 'http://localhost:3000', port = '3080'] = process.argv.slice(2)
  const edge = await startEdge(target, { port: Number(port) })
  console.log(`${edge.url} stands in front of ${target}. Enter ends every session.`)
  createInterface({ input: process.stdin }).on('line', () => {
    edge.end()
    console.log('Ended.')
  })
}
