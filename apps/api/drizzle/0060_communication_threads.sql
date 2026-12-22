-- Messages move into threads and their parties get roles. The move checks itself at the end:
-- anything that does not hold raises, and the migrator's transaction rolls all of it back.
CREATE TABLE "communication_threads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "communication_threads_workspace_id_unique" UNIQUE("workspace_id","id")
);
--> statement-breakpoint
ALTER TABLE "communication_threads" ADD CONSTRAINT "communication_threads_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "communications" ADD COLUMN "thread_id" uuid;--> statement-breakpoint
ALTER TABLE "communications" ADD COLUMN "me_as" text;--> statement-breakpoint
ALTER TABLE "communication_parties" ADD COLUMN "position" smallint;--> statement-breakpoint
ALTER TABLE "communication_parties" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "communication_parties" ADD COLUMN "label" text;--> statement-breakpoint
ALTER TABLE "communication_parties" ADD COLUMN "role" text;--> statement-breakpoint
CREATE TEMPORARY TABLE "comm_before" ON COMMIT DROP AS
  SELECT (SELECT count(*) FROM "communications") AS "messages",
         (SELECT count(*) FROM "communication_parties") AS "parties";--> statement-breakpoint
CREATE TEMPORARY TABLE "comm_waiting" ON COMMIT DROP AS
  SELECT "id", "follow_up_on" FROM "communications"
  WHERE "awaiting_reply" AND "replied_by" IS NULL;--> statement-breakpoint
-- Each reply with what it answered. A pointer at a message that is gone joins nothing.
CREATE TEMPORARY TABLE "comm_pairs" ON COMMIT DROP AS
  SELECT DISTINCT ON ("reply") "reply", "answered" FROM (
    SELECT r."id" AS "reply", a."id" AS "answered", 1 AS "by"
    FROM "communications" r
    JOIN "communications" a ON a."id" = r."reply_to" AND a."workspace_id" = r."workspace_id"
    UNION ALL
    SELECT r."id", a."id", 2
    FROM "communications" a
    JOIN "communications" r ON r."id" = a."replied_by" AND r."workspace_id" = a."workspace_id"
  ) "links"
  WHERE "reply" <> "answered"
  ORDER BY "reply", "by", "answered";--> statement-breakpoint
-- A thread takes the id of the message nothing else was answering.
CREATE TEMPORARY TABLE "comm_thread_of" ON COMMIT DROP AS
  WITH RECURSIVE "walk" ("id", "thread_id") AS (
    SELECT c."id", c."id" FROM "communications" c
    WHERE NOT EXISTS (SELECT 1 FROM "comm_pairs" x WHERE x."reply" = c."id")
    UNION ALL
    SELECT x."reply", w."thread_id" FROM "walk" w JOIN "comm_pairs" x ON x."answered" = w."id"
  )
  SELECT "id", "thread_id" FROM "walk";--> statement-breakpoint
-- A thread waits by its last message only. One that was waiting and is not the last by date
-- takes a thread of its own, so that it goes on waiting.
CREATE TEMPORARY TABLE "comm_split" ON COMMIT DROP AS
  SELECT w."id", gen_random_uuid() AS "thread_id"
  FROM "comm_waiting" w
  JOIN "comm_thread_of" t ON t."id" = w."id"
  JOIN "communications" c ON c."id" = w."id"
  WHERE EXISTS (
    SELECT 1 FROM "comm_thread_of" o
    JOIN "communications" m ON m."id" = o."id"
    WHERE o."thread_id" = t."thread_id" AND (m."occurred_at", m."id") > (c."occurred_at", c."id")
  );--> statement-breakpoint
UPDATE "comm_thread_of" t SET "thread_id" = s."thread_id" FROM "comm_split" s WHERE s."id" = t."id";--> statement-breakpoint
INSERT INTO "communication_threads" ("id", "workspace_id", "created_at", "updated_at")
  SELECT t."thread_id", c."workspace_id", min(c."created_at"), max(c."updated_at")
  FROM "comm_thread_of" t JOIN "communications" c ON c."id" = t."id"
  GROUP BY t."thread_id", c."workspace_id";--> statement-breakpoint
-- An answered message asked for nothing any more, whatever was set on it since.
UPDATE "communications" c
  SET "thread_id" = t."thread_id",
      "awaiting_reply" = c."awaiting_reply" AND c."replied_by" IS NULL
  FROM "comm_thread_of" t WHERE t."id" = c."id";--> statement-breakpoint
-- People before organisations, each by id: the order they were entered in was never kept. A role
-- only where it is certain: what I sent went to its people, or to an organisation on its own;
-- what I received is from the one person, or the one organisation, on it.
UPDATE "communication_parties" p SET "position" = n."position", "role" = n."role"
  FROM (
    SELECT cp."communication_id", cp."party_type", cp."party_id",
      row_number() OVER (
        PARTITION BY cp."communication_id"
        ORDER BY cp."party_type" = 'organisation', cp."party_id"
      ) - 1 AS "position",
      CASE
        WHEN c."channel" <> 'email' THEN NULL
        WHEN cp."party_type" = 'person' AND c."direction" = 'sent' THEN 'to'
        WHEN cp."party_type" = 'person' THEN
          CASE WHEN count(*) FILTER (WHERE cp."party_type" = 'person')
            OVER (PARTITION BY cp."communication_id") = 1 THEN 'from' END
        WHEN count(*) FILTER (WHERE cp."party_type" = 'person')
          OVER (PARTITION BY cp."communication_id") > 0 THEN NULL
        WHEN c."direction" = 'sent' THEN 'to'
        WHEN count(*) OVER (PARTITION BY cp."communication_id") = 1 THEN 'from'
      END AS "role"
    FROM "communication_parties" cp
    JOIN "communications" c ON c."id" = cp."communication_id"
  ) n
  WHERE p."communication_id" = n."communication_id"
    AND p."party_type" = n."party_type" AND p."party_id" = n."party_id";--> statement-breakpoint
DO $$
DECLARE
  "ids" text;
BEGIN
  IF (SELECT count(*) FROM "communications") <> (SELECT "messages" FROM "comm_before") THEN
    RAISE EXCEPTION 'communication threads: the number of messages changed';
  END IF;
  IF (SELECT count(*) FROM "communication_parties") <> (SELECT "parties" FROM "comm_before") THEN
    RAISE EXCEPTION 'communication threads: the number of parties changed';
  END IF;
  SELECT string_agg("id"::text, ', ' ORDER BY "id") INTO "ids" FROM (
    SELECT c."id" FROM "communications" c
    LEFT JOIN "communication_threads" t
      ON t."id" = c."thread_id" AND t."workspace_id" = c."workspace_id"
    WHERE t."id" IS NULL
    ORDER BY "id" LIMIT 20
  ) "found";
  IF "ids" IS NOT NULL THEN
    RAISE EXCEPTION 'communication threads: a message has no thread'
      USING DETAIL = 'communications, at most 20 shown: ' || "ids";
  END IF;
  SELECT string_agg("id"::text, ', ' ORDER BY "id") INTO "ids" FROM (
    SELECT t."id" FROM "communication_threads" t
    WHERE NOT EXISTS (SELECT 1 FROM "communications" c WHERE c."thread_id" = t."id")
    ORDER BY "id" LIMIT 20
  ) "found";
  IF "ids" IS NOT NULL THEN
    RAISE EXCEPTION 'communication threads: a thread has no message'
      USING DETAIL = 'threads, at most 20 shown: ' || "ids";
  END IF;
  SELECT string_agg("id"::text, ', ' ORDER BY "id") INTO "ids" FROM (
    SELECT x."reply" AS "id" FROM "comm_pairs" x
    JOIN "communications" a ON a."id" = x."answered"
    JOIN "communications" r ON r."id" = x."reply"
    WHERE a."thread_id" <> r."thread_id"
      AND NOT EXISTS (SELECT 1 FROM "comm_split" s WHERE s."id" IN (a."id", r."id"))
    ORDER BY "id" LIMIT 20
  ) "found";
  IF "ids" IS NOT NULL THEN
    RAISE EXCEPTION 'communication threads: a reply left the thread of what it answered'
      USING DETAIL = 'communications, at most 20 shown: ' || "ids";
  END IF;
  WITH "last" AS (
    SELECT DISTINCT ON ("thread_id") "id", "direction", "awaiting_reply", "follow_up_on"
    FROM "communications" ORDER BY "thread_id", "occurred_at" DESC, "id" DESC
  ),
  "now_waiting" AS (
    SELECT "id", "follow_up_on" FROM "last" WHERE "direction" = 'sent' AND "awaiting_reply"
  ),
  "changed" AS (
    (SELECT * FROM "now_waiting" EXCEPT SELECT * FROM "comm_waiting")
    UNION ALL
    (SELECT * FROM "comm_waiting" EXCEPT SELECT * FROM "now_waiting")
  )
  SELECT string_agg("id"::text, ', ' ORDER BY "id") INTO "ids"
  FROM (SELECT DISTINCT "id" FROM "changed" ORDER BY "id" LIMIT 20) "found";
  IF "ids" IS NOT NULL THEN
    RAISE EXCEPTION 'communication threads: the messages awaiting a reply changed'
      USING DETAIL = 'communications, at most 20 shown: ' || "ids";
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "communications" ALTER COLUMN "thread_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "communication_parties" ALTER COLUMN "position" SET NOT NULL;--> statement-breakpoint
DROP INDEX "communications_awaiting_idx";--> statement-breakpoint
ALTER TABLE "communications" DROP COLUMN "replied_by";--> statement-breakpoint
ALTER TABLE "communications" DROP COLUMN "reply_to";--> statement-breakpoint
ALTER TABLE "communication_parties" DROP CONSTRAINT "communication_parties_type_check";--> statement-breakpoint
ALTER TABLE "communication_parties" DROP CONSTRAINT "communication_parties_communication_id_party_type_party_id_pk";--> statement-breakpoint
ALTER TABLE "communication_parties" ALTER COLUMN "party_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "communication_parties" ADD CONSTRAINT "communication_parties_communication_id_position_pk" PRIMARY KEY("communication_id","position");--> statement-breakpoint
ALTER TABLE "communications" ADD CONSTRAINT "communications_thread_fk" FOREIGN KEY ("workspace_id","thread_id") REFERENCES "public"."communication_threads"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "communication_parties_one_idx" ON "communication_parties" USING btree ("communication_id","party_type","party_id") WHERE "communication_parties"."party_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "communication_parties_address_one_idx" ON "communication_parties" USING btree ("communication_id",lower("address")) WHERE "communication_parties"."party_type" = 'address';--> statement-breakpoint
CREATE UNIQUE INDEX "communication_parties_from_idx" ON "communication_parties" USING btree ("communication_id") WHERE "communication_parties"."role" = 'from';--> statement-breakpoint
CREATE INDEX "communication_parties_address_idx" ON "communication_parties" USING btree (lower("address")) WHERE "communication_parties"."address" is not null;--> statement-breakpoint
CREATE INDEX "communications_thread_idx" ON "communications" USING btree ("thread_id","occurred_at","id");--> statement-breakpoint
CREATE INDEX "communications_awaiting_idx" ON "communications" USING btree ("workspace_id","follow_up_on") WHERE "communications"."awaiting_reply";--> statement-breakpoint
ALTER TABLE "communication_parties" ADD CONSTRAINT "communication_parties_role_check" CHECK ("communication_parties"."role" in ('from', 'to', 'cc', 'bcc'));--> statement-breakpoint
ALTER TABLE "communication_parties" ADD CONSTRAINT "communication_parties_named_check" CHECK (case when "communication_parties"."party_type" = 'address'
        then "communication_parties"."party_id" is null and "communication_parties"."address" is not null
        else "communication_parties"."party_id" is not null end);--> statement-breakpoint
ALTER TABLE "communication_parties" ADD CONSTRAINT "communication_parties_type_check" CHECK ("communication_parties"."party_type" in ('person', 'organisation', 'address'));--> statement-breakpoint
ALTER TABLE "communications" ADD CONSTRAINT "communications_me_as_check" CHECK ("communications"."me_as" in ('to', 'cc', 'bcc'));
