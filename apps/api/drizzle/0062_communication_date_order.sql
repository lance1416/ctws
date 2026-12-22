DROP INDEX "communications_workspace_occurred_idx";--> statement-breakpoint
CREATE INDEX "communications_workspace_occurred_idx" ON "communications" USING btree ("workspace_id","occurred_at","id");