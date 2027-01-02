ALTER TABLE "meetings" ADD COLUMN "changed_by_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notes" ADD COLUMN "changed_by_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "changed_by_at" timestamp with time zone;