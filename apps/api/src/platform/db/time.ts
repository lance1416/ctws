import { sql, type SQL, type SQLWrapper } from 'drizzle-orm'

/** An instant as a `timestamptz` literal for raw SQL. */
export const instant = (now: Date): SQL => sql`${now.toISOString()}::timestamptz`

/**
 * When a row that was last edited at `had` is edited at `now`: always later than `had`, though the
 * request that writes may have started before the one that wrote `had`. A page takes the later
 * edit for the newer.
 */
export const editedAt = (now: Date, had: SQLWrapper): SQL<Date> =>
  sql`greatest(${instant(now)}, ${had} + interval '1 millisecond')`

/** Wall-clock time in `zone` at `now`, as a naive timestamp. */
export const localNow = (now: Date, zone: string): SQL =>
  sql`(${instant(now)} at time zone ${zone})`

/** The account's calendar day at `now`. */
export const localDay = (now: Date, zone: string): SQL => sql`(${localNow(now, zone)})::date`

/**
 * The instant a local day starts, `offsetDays` after today. The days are added to the naive local
 * timestamp, so a DST day keeps its 23 or 25 hours.
 */
export const dayStart = (now: Date, zone: string, offsetDays = 0): SQL =>
  sql`((date_trunc('day', ${localNow(now, zone)}) + make_interval(days => ${offsetDays}::int)) at time zone ${zone})`

/** The instant this week's Monday starts in `zone`. */
export const weekStart = (now: Date, zone: string): SQL =>
  sql`(date_trunc('week', ${localNow(now, zone)}) at time zone ${zone})`
