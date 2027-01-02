import {
  DAY_MS,
  REFUSED_KEPT,
  TRACE_DAYS,
  type Traced,
  traceId,
  type UserId,
  type WorkspaceId,
} from '@ctws/contracts'
import { lt, sql } from 'drizzle-orm'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Queryable } from '../../platform/db/client'
import { newId } from '../../platform/db/ids'
import { addressOf } from '../../platform/http/address'
import { workLog } from '../../platform/http/log'
import { browserOf } from './browser'
import { traceLines } from './tables'

/** When a request came, and from where. */
export type Sender = { at: Date; address: string | null; browser: string | null }

export const senderOf = (req: FastifyRequest): Sender => ({
  at: req.server.clock(),
  address: addressOf(req),
  browser: browserOf(req.headers['user-agent']),
})

/** Who did it, to whom, and in which team. */
type Whom = { userId: UserId | null; aboutId?: UserId; teamId?: WorkspaceId }

/** Writes one line. Given the transaction of a change, the two stand or fall together. */
export async function trace(q: Queryable, from: Sender, what: Traced, whom: Whom): Promise<void> {
  await q.insert(traceLines).values({ id: newId(traceId), ...from, what, ...whom })
}

/**
 * For a sign-in and a sign-out, which are never refused because the line on them could not be
 * written: the failure goes to the server's log.
 */
export function traceAside(
  app: FastifyInstance,
): (req: FastifyRequest, what: Traced, userId: UserId | null) => Promise<void> {
  const failed = workLog(app.clock)
  return (req, what, userId) =>
    trace(app.db, senderOf(req), what, { userId }).catch((err) => failed('trace', err))
}

/** The oldest line there is at `now`. */
export const traceSince = (now: Date) => new Date(now.getTime() - TRACE_DAYS * DAY_MS)

/** Removes the lines whose days are over, and of the refused sign-ins all but the newest. */
export async function sweepTrace(q: Queryable, now: Date): Promise<void> {
  await q.delete(traceLines).where(lt(traceLines.at, traceSince(now)))
  await q.execute(sql`
    delete from trace_lines t using (
      select at, id from trace_lines where what = 'sign_in_refused'
      order by at desc, id desc offset ${REFUSED_KEPT} limit 1
    ) first
    where t.what = 'sign_in_refused' and (t.at, t.id) <= (first.at, first.id)`)
}
