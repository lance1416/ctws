import type { Channel, Direction, Turn } from '@ctws/contracts'
import { sql, type SQL } from 'drizzle-orm'
import { ident } from '../../platform/db/sql'
import type { Communication } from './tables'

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

/**
 * Whose turn a row says it is, and the day of it. What a sent one waits for is in the columns that
 * were there first (`awaiting_reply`, `follow_up_on`); the rest is in `turn` and `turn_on`. A
 * version before those may write the first two on any row, so they win.
 */
const says = (alias: string, turn: SQL): SQL => {
  const row = ident(alias)
  // True or false, never null: it is also negated and sorted by.
  return sql`((${row}.awaiting_reply or (${row}.turn is not null and ${row}.turn ${turn}))
    and ${isLast(alias)})`
}

/** The row is the message its thread waits on: the last one, and the turn is theirs. */
export const waits = (alias: string): SQL => says(alias, sql`= 'them'`)

/** The row is the last of its thread and says whose turn it is, theirs or mine. */
export const owed = (alias: string): SQL => says(alias, sql`in ('them', 'me')`)

/** The day of a row's turn. */
export const dueOn = (alias: string): SQL => {
  const row = ident(alias)
  return sql`(case when ${row}.awaiting_reply then ${row}.follow_up_on else ${row}.turn_on end)`
}

/*
 * Which way a message went, where that says whose turn it is or whether a reply is missing. A
 * contact in person went neither way, whatever direction its row keeps: earlier versions kept
 * either, and still do.
 */
type Way = { direction: Direction; channel: Channel }

export const cameIn = ({ direction, channel }: Way): boolean =>
  channel !== 'in_person' && direction === 'received'

export const wentOut = ({ direction, channel }: Way): boolean =>
  channel !== 'in_person' && direction === 'sent'

/** `cameIn` and `wentOut` of a row. */
export const rowCameIn = (alias: string): SQL => {
  const row = ident(alias)
  return sql`(${row}.channel <> 'in_person' and ${row}.direction = 'received')`
}
export const rowWentOut = (alias: string): SQL => {
  const row = ident(alias)
  return sql`(${row}.channel <> 'in_person' and ${row}.direction = 'sent')`
}

/** The row is word from them, which ends a wait for it: it came in, or we met. */
export const heardIn = (alias: string): SQL => {
  const row = ident(alias)
  return sql`(${row}.direction = 'received' or ${row}.channel = 'in_person')`
}

type Stored = Pick<Communication, 'awaitingReply' | 'followUpOn' | 'turn' | 'turnOn'>

export type Said = { turn: Turn | null; on: string | null }

/** What a stored message says, whether or not it is still the last. */
export const saidBy = (row: Stored): Said =>
  row.awaitingReply
    ? { turn: 'them', on: row.followUpOn }
    : { turn: row.turn, on: row.turn === null || row.turn === 'nobody' ? null : row.turnOn }

/** The columns that hold it. */
export const storing = (direction: Direction, { turn, on }: Said): Stored => {
  const waiting = turn === 'them' && direction === 'sent'
  const day = turn === 'nobody' || turn === null ? null : on
  return waiting
    ? { awaitingReply: true, followUpOn: day, turn: null, turnOn: null }
    : { awaitingReply: false, followUpOn: null, turn, turnOn: day }
}
