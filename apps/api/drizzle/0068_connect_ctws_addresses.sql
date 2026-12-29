-- The address of a thing's own page, saved as a resource of another thing, is a connection. Each
-- gets the connection beside the resource, which stays as it is: the app shows the connection in
-- its place. A pinned one is a shortcut and is left alone. Only an address of something the same
-- account has counts, so the host is not looked at. Run again, it adds nothing.
WITH addressed AS MATERIALIZED (
  SELECT r.id, r.workspace_id, r.owner_type, r.owner_id, btrim(r.name) AS name, r.created_at,
    regexp_match(r.url, '^https?://[^/?#]+(?:/[^?#]*)?\?task=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$', 'i') AS beside,
    regexp_match(r.url, '^https?://[^/?#]+/(projects|tasks|people|organisations|meetings|communication|reading|notes)/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/?$', 'i') AS page
  FROM resources r
  WHERE r.pinned_rank IS NULL
), named AS MATERIALIZED (
  -- Ids are compared as text: an address is never cast, so none can stop the migration.
  SELECT id, workspace_id, owner_type, owner_id, name, created_at,
    CASE WHEN beside IS NOT NULL THEN 'tasks' ELSE lower(page[1]) END AS kind,
    lower(coalesce(beside[1], page[2])) AS thing
  FROM addressed WHERE beside IS NOT NULL OR page IS NOT NULL
), things AS (
  SELECT n.id AS resource, 'project' AS type, t.id, t.name AS title FROM named n JOIN projects t
    ON n.kind = 'projects' AND t.id::text = n.thing AND t.workspace_id = n.workspace_id AND t.deleted_at IS NULL
  UNION ALL SELECT n.id, 'task', t.id, t.title FROM named n JOIN tasks t
    ON n.kind = 'tasks' AND t.id::text = n.thing AND t.workspace_id = n.workspace_id AND t.deleted_at IS NULL
  UNION ALL SELECT n.id, 'person', t.id, t.name FROM named n JOIN people t
    ON n.kind = 'people' AND t.id::text = n.thing AND t.workspace_id = n.workspace_id AND t.deleted_at IS NULL
  UNION ALL SELECT n.id, 'organisation', t.id, t.name FROM named n JOIN organisations t
    ON n.kind = 'organisations' AND t.id::text = n.thing AND t.workspace_id = n.workspace_id
  UNION ALL SELECT n.id, 'meeting', t.id, t.title FROM named n JOIN meetings t
    ON n.kind = 'meetings' AND t.id::text = n.thing AND t.workspace_id = n.workspace_id AND t.deleted_at IS NULL
  UNION ALL SELECT n.id, 'communication', t.id, t.subject FROM named n JOIN communications t
    ON n.kind = 'communication' AND t.id::text = n.thing AND t.workspace_id = n.workspace_id
  UNION ALL SELECT n.id, 'reading', t.id, t.title FROM named n JOIN reading_items t
    ON n.kind = 'reading' AND t.id::text = n.thing AND t.workspace_id = n.workspace_id AND t.deleted_at IS NULL
  UNION ALL SELECT n.id, 'note', t.id, t.title FROM named n JOIN notes t
    ON n.kind = 'notes' AND t.id::text = n.thing AND t.workspace_id = n.workspace_id
), pairs AS (
  -- One for each two things, the oldest, whichever of them holds the address and however often.
  SELECT DISTINCT ON (least(n.owner_id, t.id), greatest(n.owner_id, t.id))
    n.workspace_id, n.owner_type, n.owner_id, t.type, t.id,
    CASE WHEN n.name = '' OR n.name = btrim(t.title) THEN NULL ELSE n.name END AS note, n.created_at
  FROM named n JOIN things t ON t.resource = n.id
  WHERE t.id <> n.owner_id
  ORDER BY least(n.owner_id, t.id), greatest(n.owner_id, t.id), n.created_at, n.id
)
INSERT INTO relations (id, workspace_id, from_type, from_id, to_type, to_id, origin, note, created_at)
SELECT gen_random_uuid(), p.workspace_id, p.owner_type, p.owner_id, p.type, p.id, 'manual', p.note, p.created_at
FROM pairs p
WHERE NOT EXISTS (
  SELECT 1 FROM relations r
  WHERE r.origin = 'manual' AND (
    (r.from_type = p.owner_type AND r.from_id = p.owner_id AND r.to_type = p.type AND r.to_id = p.id)
    OR (r.to_type = p.owner_type AND r.to_id = p.owner_id AND r.from_type = p.type AND r.from_id = p.id))
)
ON CONFLICT DO NOTHING;
