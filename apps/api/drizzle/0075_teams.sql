ALTER TABLE "meetings" ADD COLUMN "made_by_id" uuid;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "changed_by_id" uuid;--> statement-breakpoint
ALTER TABLE "notes" ADD COLUMN "made_by_id" uuid;--> statement-breakpoint
ALTER TABLE "notes" ADD COLUMN "changed_by_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "made_by_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "changed_by_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD COLUMN "role" text DEFAULT 'owner' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "kind" text DEFAULT 'private' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "color" text;--> statement-breakpoint
ALTER TABLE "deletions" ADD COLUMN "by_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "by_id" uuid;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_made_by_id_users_id_fk" FOREIGN KEY ("made_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_changed_by_id_users_id_fk" FOREIGN KEY ("changed_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_made_by_id_users_id_fk" FOREIGN KEY ("made_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_changed_by_id_users_id_fk" FOREIGN KEY ("changed_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_made_by_id_users_id_fk" FOREIGN KEY ("made_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_changed_by_id_users_id_fk" FOREIGN KEY ("changed_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deletions" ADD CONSTRAINT "deletions_by_id_users_id_fk" FOREIGN KEY ("by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_by_id_users_id_fk" FOREIGN KEY ("by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_role_check" CHECK ("workspace_members"."role" in ('owner', 'member'));--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_kind_check" CHECK ("workspaces"."kind" in ('private', 'team'));--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_color_check" CHECK ("workspaces"."color" in ('blue', 'amber', 'green', 'violet', 'red', 'olive', 'teal', 'pink'));--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_team_named" CHECK (("workspaces"."kind" = 'team') = ("workspaces"."name" is not null) and ("workspaces"."kind" = 'team') = ("workspaces"."color" is not null));