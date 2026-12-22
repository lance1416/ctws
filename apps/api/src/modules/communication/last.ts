import { sql, type SQL } from 'drizzle-orm'
import { ident } from '../../platform/db/sql'

/**
 * A thread's last message is its latest by date, then id. Whether a thread waits and whose turn
 * it is are read from that message and nowhere else. `alias` names the row asked about.
 */
export const isLast = (alias: string): SQL => {
  const row = ident(alias)
  return sql`not exists (
    select 1 from communications later
    where later.thread_id = ${row}.thread_id
      and (later.occurred_at, later.id) > (${row}.occurred_at, ${row}.id))`
}

/** The row is the message its thread waits on: the last one, sent, and asking for a reply. */
export const waits = (alias: string): SQL => {
  const row = ident(alias)
  return sql`(${row}.direction = 'sent' and ${row}.awaiting_reply and ${isLast(alias)})`
}
