import {
  BOUNDED,
  TRACED,
  type Traced,
  type TraceId,
  type UserId,
  type WorkspaceId,
} from '@ctws/contracts'
import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { inList } from '../../platform/db/sql'

/**
 * Who signed in, and who let whom into a team, from where. A line is of the past: its ids point at
 * no table, so that it outlives an account or a team that is gone for ever, and so that writing one
 * waits for no row that somebody has locked. Nothing removes a line but time, and for some
 * kinds how many of them an account has.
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
    // For the clean-up of each minute, which counts them.
    index('trace_lines_bounded_idx')
      .on(t.what, t.userId, t.at.desc().nullsFirst(), t.id.desc().nullsFirst())
      .where(inList(t.what, BOUNDED)),
    check('trace_lines_what_check', inList(t.what, TRACED)),
  ],
)
