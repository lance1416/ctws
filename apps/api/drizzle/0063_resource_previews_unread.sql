-- A link added while cards were off was marked 'none' without being read. It waits again: it is
-- fetched when cards are on. A card that was read and gave anything is left as it is.
UPDATE "resources" SET "preview_state" = 'pending'
WHERE "preview_state" = 'none' AND "preview_title" IS NULL AND "preview_site" IS NULL
  AND "icon_id" IS NULL AND "image_id" IS NULL;
