ALTER TABLE "communications" ADD COLUMN "turn" text;--> statement-breakpoint
ALTER TABLE "communications" ADD COLUMN "turn_on" date;--> statement-breakpoint
CREATE INDEX "communications_turn_idx" ON "communications" USING btree ("workspace_id","turn_on") WHERE "communications"."turn" is not null;--> statement-breakpoint
ALTER TABLE "communications" ADD CONSTRAINT "communications_turn_check" CHECK ("communications"."turn" in ('them', 'me', 'nobody'));--> statement-breakpoint
ALTER TABLE "communications" ADD CONSTRAINT "communications_turn_on_check" CHECK ("communications"."turn_on" is null or ("communications"."turn" is not null and "communications"."turn" in ('them', 'me')));