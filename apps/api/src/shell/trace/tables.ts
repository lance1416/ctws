import { TRACED, type Traced, type TraceId, type UserId, type WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { inList } from '../../platform/db/sql'

/**
 * Who signed in, and who let whom into a team, from where. A line is of the past: its ids point at
 * no table, so that it outlives an account or a team that is gone for ever, and so that writing one
 * waits for no row that somebody has locked. Nothing but time, and for refused sign-ins their
 * number, removes a line.
 */
export const traceLines = pgTable(
  'trace_lines',
  {
    id: uuid('id').$type<TraceId>().primaryKey(),
    at: timestamp('at', { withTimezone: true }).notNull(),
    what: text('what').$type<Traced>().notNull(),
    /** Who did it; empty for a sign-in to an account that there is not. */
    userId: uuid('user_id').$type<UserId>(),
    aboutId: uuid('about_id').$type<UserId>(),
    /** A team, never a private workspace. */
    teamId: uuid('team_id').$type<WorkspaceId>(),
    address: text('address'),
    browser: text('browser'),
  },
  (t) => [
    index('trace_lines_at_idx').on(t.at, t.id),
    index('trace_lines_refused_idx')
      .on(t.at, t.id)
      .where(sql`${t.what} = 'sign_in_refused'`),
    check('trace_lines_what_check', inList(t.what, TRACED)),
  ],
)
