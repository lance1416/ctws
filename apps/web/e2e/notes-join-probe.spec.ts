import http from 'node:http'
import { expect, test } from '@playwright/test'
import { PASSWORD, freshEmail, gate, WEB } from './helpers'
// TEMPORARY, not to be merged. Which way of cutting the second tab off loses its last words: a
// `page.route` in the tab that closes, or a proxy outside the browser. Each run prints one line.
const WRITES = /\/api\/v1\/notes(\/days\/[^/]+)?$/
const READS = /\/api\/v1\/notes(\/days\/[^/]+)?(\?.*)?$/
test.describe.configure({ retries: 0 })
for (const mode of ['route', 'proxy'] as const)
  for (const when of ['atonce', 'refused'] as const)
    for (let run = 1; run <= 25; run++)
      test(`probe ${mode} ${when} ${run}`, async ({ browser, baseURL }) => {
        const to = new URL(baseURL!)
        const log: string[] = []
        let t0 = Date.now()
        const mark = (w: string) => log.push(`${Date.now() - t0} ${w}`)
        const [landed, lost] = [gate(), gate()]
        let held = false
        const server = http.createServer((req, res) => {
          const chunks: Buffer[] = []
          const isNotes = /\/api\/v1\/notes/.test(req.url!)
          const isOther = req.headers['x-tab'] === 'other'
          const isWrite = isNotes && req.method !== 'GET'
          if (isWrite)
            mark(`head ${req.method} leaving=${String(req.headers['x-ctws-leaving'] ?? '-')}`)
          req.on('data', (c: Buffer) => chunks.push(c))
          req.on('end', () => {
            if (mode === 'proxy' && isOther && isNotes && req.method === 'GET')
              return void req.socket.destroy()
            const hold = mode === 'proxy' && when === 'refused' && isOther && isWrite && !held
            if (hold) held = true
            const out = http.request(
              {
                host: to.hostname,
                port: to.port,
                path: req.url,
                method: req.method,
                headers: req.headers,
              },
              (r) => {
                if (isWrite) mark(`answer ${r.statusCode}`)
                const go = () => {
                  if (res.destroyed) return void r.resume()
                  res.writeHead(r.statusCode!, r.headers)
                  r.pipe(res)
                }
                if (!hold) return go()
                landed.open()
                void lost.wait.then(go)
              },
            )
            out.on('error', () => res.destroy())
            out.end(Buffer.concat(chunks))
          })
        })
        await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
        const context = await browser.newContext({
          baseURL: `http://localhost:${(server.address() as { port: number }).port}`,
        })
        const reg = await context.request.post('/api/v1/auth/register', {
          headers: WEB,
          data: { email: freshEmail(), password: PASSWORD, timezone: 'Europe/London' },
        })
        expect(reg.status()).toBe(201)
        const other = await context.newPage()
        await other.addInitScript(() => {
          const say = (w: string) =>
            localStorage.setItem('zz', `${localStorage.getItem('zz') ?? ''}|${w}`)
          window.addEventListener('pagehide', () => say('pagehide'), true)
          document.addEventListener('visibilitychange', () => say(document.visibilityState), true)
          const real = window.fetch
          window.fetch = (...a) => {
            if (a[1]?.method && a[1].method !== 'GET')
              say(`fetch ${new Headers(a[1].headers).get('x-ctws-leaving') ?? '-'}`)
            return real(...a)
          }
        })
        await other.goto('/today/wrap-up')
        await other.getByRole('textbox', { name: /^Notes on / }).click()
        await expect(other.locator('[data-markdown-editor] .cm-content')).toBeFocused()
        if (mode === 'proxy') await other.setExtraHTTPHeaders({ 'x-tab': 'other' })
        else
          await other.route(READS, (r) =>
            r.request().method() === 'GET' ? r.abort() : r.fallback(),
          )
        const page = await context.newPage()
        await page.goto('/today/wrap-up')
        await page.getByRole('textbox', { name: /^Notes on / }).click()
        await expect(page.locator('[data-markdown-editor] .cm-content')).toBeFocused()
        await page.keyboard.type('Theirs')
        const stored = async () =>
          (
            (await (await context.request.get('/api/v1/notes', { headers: WEB })).json()) as {
              notes: { body: string }[]
            }
          ).notes.map((n) => n.body)
        await expect.poll(stored).toEqual(['Theirs'])
        if (mode === 'route')
          await other.route(WRITES, async (r) => {
            if (r.request().method() === 'GET') return r.fallback()
            mark('route handler asked')
            if (held || when === 'atonce')
              return r.fallback().then(
                () => mark('route let go'),
                (e: unknown) => mark(`fallback failed ${String(e)}`),
              )
            held = true
            const response = await r.fetch()
            landed.open()
            await lost.wait
            await r.fulfill({ response }).catch(() => {})
          })
        await other.keyboard.type('Mine')
        if (when === 'refused') await landed.wait
        else await other.evaluate(() => new Promise((r) => requestIdleCallback(r)))
        t0 = Date.now()
        await other.close()
        mark('closed')
        lost.open()
        let kept = false
        for (let i = 0; i < 40 && !kept; i++) {
          kept = (await stored())[0] === 'Theirs\n\nMine'
          if (!kept) await new Promise((r) => setTimeout(r, 100))
        }
        const record = JSON.stringify({
          mode,
          when,
          run,
          kept,
          log,
          page: await page.evaluate(() => localStorage.getItem('zz')),
        })
        console.log(`PROBE ${record}`)
        await context.close()
        server.closeAllConnections()
        expect(kept, record).toBe(true)
      })
