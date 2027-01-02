CREATE TABLE "trace_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"what" text NOT NULL,
	"user_id" uuid,
	"about_id" uuid,
	"team_id" uuid,
	"address" text,
	"browser" text,
	CONSTRAINT "trace_lines_what_check" CHECK ("trace_lines"."what" in ('signed_in', 'sign_in_refused', 'signed_out', 'password_changed', 'reset_link_made', 'password_reset', 'team_made', 'team_deleted', 'team_restored', 'invited', 'invitation_withdrawn', 'joined', 'left', 'removed'))
);
--> statement-breakpoint
CREATE INDEX "trace_lines_at_idx" ON "trace_lines" USING btree ("at","id");--> statement-breakpoint
CREATE INDEX "trace_lines_bounded_idx" ON "trace_lines" USING btree ("what","user_id","at" DESC NULLS FIRST,"id" DESC NULLS FIRST) WHERE "trace_lines"."what" in ('signed_in', 'sign_in_refused', 'signed_out');