import { sql, type SQL } from 'drizzle-orm'
import { ident } from '../../platform/db/sql'

/**
 * A thread's last message is its latest by date, then id. Whether a thread waits and whose turn
 * it is are read from that message and nowhere else. `alias` names the row asked about.
 */
export const isLast = (alias: string): SQL => {
  const row = ident(alias)
  // A lookup for each row asked about, by the thread's index. Written as `not exists`, the planner
  // may read every message to answer it.
  return sql`${row}.id = (
    select later.id from communications later
    where later.thread_id = ${row}.thread_id
    order by later.occurred_at desc, later.id desc
    limit 1)`
}

/** The row is the message its thread waits on: the last one, sent, and asking for a reply. */
export const waits = (alias: string): SQL => {
  const row = ident(alias)
  return sql`(${row}.direction = 'sent' and ${row}.awaiting_reply and ${isLast(alias)})`
}
