CREATE INDEX "communication_threads_title_idx" ON "communication_threads" USING btree ("workspace_id",lower(regexp_replace(regexp_replace("title",
    '^(\s*(re|fwd|fw)\s*[:：])+', '', 'i'),
    '^\s+|\s+$', '', 'g')));--> statement-breakpoint
CREATE INDEX "communications_subject_idx" ON "communications" USING btree ("workspace_id",lower(regexp_replace(regexp_replace("subject",
    '^(\s*(re|fwd|fw)\s*[:：])+', '', 'i'),
    '^\s+|\s+$', '', 'g')));