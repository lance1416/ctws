import { sql, type SQL } from 'drizzle-orm'

/**
 * A change reversed this soon was taken back, by the Undo offered with it or at once by hand: a
 * minute, and ten seconds for a slow line and the turn of each task in an Undo of many.
 */
export const TAKEN_BACK_MS = 70_000

/**
 * A log as it stands: a change and the taking back of it are not in it, as if neither had
 * happened. One that someone else put back stands, and so does the putting back; one written before
 * the log said who has nobody, and anyone takes it back. Of a run of changes each reversing the one
 * before, an odd one is left, the last.
 * `rows` selects rows of `events`, whole things at a time; a thing's rows of one type are one
 * log, and `reversible` says of `ev` whether it can take the one before it back. A table in
 * itself, to be read as `events` is.
 */
export const standing = (rows: SQL, reversible: SQL): SQL => sql`(
  select * from (
    select runs.*,
      count(*) over (partition by object_id, type, run) as run_length,
      row_number() over (
        partition by object_id, type, run order by occurred_at desc, id desc
      ) as from_run_end
    from (
      select steps.*,
        count(*) filter (where not reverses) over (
          partition by object_id, type order by occurred_at, id
        ) as run
      from (
        select ev.*,
          coalesce(
            ${reversible}
              and ev.payload -> 'from' = lag(ev.payload -> 'to') over same
              and ev.payload -> 'to' = lag(ev.payload -> 'from') over same
              and (lag(ev.by_id) over same is null or lag(ev.by_id) over same = ev.by_id)
              and ev.occurred_at - lag(ev.occurred_at) over same
                <= ${`${TAKEN_BACK_MS} milliseconds`}::interval,
            false
          ) as reverses
        from (${rows}) ev
        window same as (partition by ev.object_id, ev.type order by ev.occurred_at, ev.id)
      ) steps
    ) runs
  ) counted
  where run_length % 2 = 1 and from_run_end = 1
)`
