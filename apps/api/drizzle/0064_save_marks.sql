CREATE TABLE "save_marks" (
	"workspace_id" uuid NOT NULL,
	"place" text NOT NULL,
	"editor" text NOT NULL,
	"save" bigint NOT NULL,
	"title" text,
	CONSTRAINT "save_marks_workspace_id_place_editor_pk" PRIMARY KEY("workspace_id","place","editor")
);
--> statement-breakpoint
ALTER TABLE "save_marks" ADD CONSTRAINT "save_marks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;