-- A cancelled occurrence keeps its own time and length, so that taking it back restores them.
ALTER TABLE "meeting_exceptions" DROP CONSTRAINT "meeting_exceptions_cancelled_is_bare";--> statement-breakpoint
-- A note of a meeting that happens once, left under the time the meeting had before it was moved,
-- goes to the time it has now. Only where nothing else is possible: the meeting never repeated,
-- it has this one dated note and no other, and its time is exactly one instant in its zone. Notes
-- of a series are not guessed at: the series' page lists them.
DO $$
DECLARE
  detached integer;
  moved integer;
BEGIN
  SELECT count(*) INTO detached
  FROM notes n
  JOIN meetings m ON m.id = n.anchor_id AND m.workspace_id = n.workspace_id
  WHERE n.anchor_type = 'meeting' AND m.rrule IS NULL AND n.occurrence_id <> m.starts_local;

  WITH alone AS MATERIALIZED (
    SELECT n.id, m.starts_local, m.time_zone
    FROM notes n
    JOIN meetings m ON m.id = n.anchor_id AND m.workspace_id = n.workspace_id
    WHERE n.anchor_type = 'meeting' AND m.rrule IS NULL AND n.occurrence_id <> m.starts_local
      AND (SELECT count(*) FROM notes o
           WHERE o.anchor_type = 'meeting' AND o.anchor_id = m.id AND o.occurrence_id IS NOT NULL) = 1
      -- Once a series, its notes may be of other dates.
      AND NOT EXISTS (SELECT 1 FROM events e
                      WHERE e.object_type = 'meeting' AND e.object_id = m.id
                        AND (e.payload ->> 'field' = 'rrule' OR e.payload -> 'to' ? 'continuedFrom'))
      -- A zone named some other way than the database names it is left alone.
      AND EXISTS (SELECT 1 FROM pg_timezone_names z WHERE z.name = m.time_zone)
  ), timed AS MATERIALIZED (
    SELECT id, starts_local, time_zone, starts_local::timestamp AS local,
           starts_local::timestamp AT TIME ZONE time_zone AS instant
    FROM alone
  ), clear AS (
    SELECT id, starts_local, instant
    FROM timed t
    -- Skipped by the clocks going forward, or there twice when they go back: not clear.
    WHERE t.instant AT TIME ZONE t.time_zone = t.local
      AND NOT EXISTS (
        SELECT 1
        FROM unnest(ARRAY['-2 hours', '-1 hour', '-30 minutes', '30 minutes', '1 hour', '2 hours']::interval[]) AS by(shift)
        WHERE (t.instant + by.shift) AT TIME ZONE t.time_zone = t.local
      )
  )
  UPDATE notes n SET occurrence_id = c.starts_local, held_at = c.instant
  FROM clear c WHERE n.id = c.id;
  GET DIAGNOSTICS moved = ROW_COUNT;

  RAISE NOTICE 'repair: moved % detached notes of one-off meetings, left %', moved, detached - moved;
END $$;
