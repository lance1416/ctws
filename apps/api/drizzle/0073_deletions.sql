CREATE TABLE "deletions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"object_type" text NOT NULL,
	"object_id" uuid NOT NULL,
	"title" text NOT NULL,
	"deleted_at" timestamp with time zone NOT NULL,
	"until" timestamp with time zone NOT NULL,
	"facts" jsonb,
	"kept" jsonb,
	"restored_at" timestamp with time zone,
	CONSTRAINT "deletions_type_check" CHECK ("deletions"."object_type" in ('task', 'reading', 'person', 'meeting', 'project', 'organisation', 'communication', 'note', 'folder', 'resource'))
);
--> statement-breakpoint
ALTER TABLE "tombstones" ADD COLUMN "deletion_id" uuid;--> statement-breakpoint
ALTER TABLE "deletions" ADD CONSTRAINT "deletions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deletions_workspace_idx" ON "deletions" USING btree ("workspace_id","deleted_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "tombstones" ADD CONSTRAINT "tombstones_deletion_id_deletions_id_fk" FOREIGN KEY ("deletion_id") REFERENCES "public"."deletions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tombstones_deletion_idx" ON "tombstones" USING btree ("deletion_id");