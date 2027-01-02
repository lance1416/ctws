-- A workspace has one owner at most, which the index below holds. Which of two is the right one only
-- the person who runs this server can say: nothing is repaired here, and the whole upgrade stops.
DO $$
DECLARE
  "ids" text;
BEGIN
  SELECT string_agg("workspace_id"::text, ', ' ORDER BY "workspace_id") INTO "ids" FROM (
    SELECT "workspace_id" FROM "workspace_members"
    WHERE "role" = 'owner'
    GROUP BY "workspace_id" HAVING count(*) > 1
    ORDER BY "workspace_id" LIMIT 20
  ) "found";
  IF "ids" IS NOT NULL THEN
    RAISE EXCEPTION 'members: a workspace has more than one owner'
      USING DETAIL = 'workspaces, at most 20 shown: ' || "ids";
  END IF;
END $$;--> statement-breakpoint
CREATE TABLE "password_resets" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"made_by_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "invitations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"made_by_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"used_by_id" uuid,
	"withdrawn_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "deletions" DROP CONSTRAINT "deletions_type_check";--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "deleted_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "password_resets" ADD CONSTRAINT "password_resets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_resets" ADD CONSTRAINT "password_resets_made_by_id_users_id_fk" FOREIGN KEY ("made_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_made_by_id_users_id_fk" FOREIGN KEY ("made_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_used_by_id_users_id_fk" FOREIGN KEY ("used_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invitations_token_hash_idx" ON "invitations" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_members_owner_key" ON "workspace_members" USING btree ("workspace_id") WHERE "workspace_members"."role" = 'owner';--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_deleted_check" CHECK ("workspaces"."deleted_until" is null or "workspaces"."kind" = 'team');--> statement-breakpoint
ALTER TABLE "deletions" ADD CONSTRAINT "deletions_type_check" CHECK ("deletions"."object_type" in ('task', 'reading', 'person', 'meeting', 'project', 'organisation', 'communication', 'note', 'folder', 'resource', 'team'));