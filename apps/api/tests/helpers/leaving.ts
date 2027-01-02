import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { FastifyInstance } from 'fastify'

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/**
 * Makes each answer of `app` take a while to leave, and gives a client on a real connection that
 * goes away in that while. Before the app is ready.
 */
export function slowToLeave(app: FastifyInstance) {
  let isLeaving = () => {}
  app.addHook('onSend', async () => {
    isLeaving()
    await pause(50)
  })
  return async (method: string, headers: Record<string, string> = {}, body?: string) => {
    if (!app.server.listening) await app.listen({ port: 0, host: '127.0.0.1' })
    const { port } = app.server.address() as AddressInfo
    const begun = new Promise<void>((done) => (isLeaving = done))
    const client = request({ port, host: '127.0.0.1', method, headers, agent: false })
    client.on('error', () => {})
    client.end(body)
    await begun
    client.destroy()
    // Until well after the answer would have left.
    await pause(120)
  }
}
