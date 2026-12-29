-- Two moves at once could put two folders in each other, and then neither showed. Each loop is
-- opened at its latest move: that folder goes to the top, under a free name. Run again, it finds none.
DO $$
DECLARE
  folder note_folders%ROWTYPE;
  candidate text;
  suffix int;
  broken int := 0;
BEGIN
  LOOP
    WITH RECURSIVE up (start, at, seen) AS (
      SELECT id, parent_id, ARRAY[]::uuid[] FROM note_folders WHERE parent_id IS NOT NULL
      UNION ALL
      SELECT up.start, f.parent_id, up.seen || f.id
      FROM up JOIN note_folders f ON f.id = up.at
      WHERE up.at <> up.start AND NOT up.at = ANY (up.seen) AND f.parent_id IS NOT NULL
    )
    SELECT f.* INTO folder FROM note_folders f
    WHERE f.id IN (SELECT start FROM up WHERE at = start)
    ORDER BY f.updated_at DESC, f.id DESC
    LIMIT 1;
    EXIT WHEN NOT FOUND;

    candidate := folder.name;
    suffix := 1;
    WHILE EXISTS (SELECT 1 FROM note_folders f
                  WHERE f.workspace_id = folder.workspace_id AND f.parent_id IS NULL
                    AND f.name = candidate) LOOP
      suffix := suffix + 1;
      candidate := left(folder.name, 190) || ' ' || suffix;
    END LOOP;
    UPDATE note_folders SET parent_id = NULL, name = candidate WHERE id = folder.id;
    broken := broken + 1;
  END LOOP;

  RAISE NOTICE 'repair: opened % loops of note folders', broken;
END $$;
