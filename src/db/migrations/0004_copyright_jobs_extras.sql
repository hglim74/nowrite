-- T-104 custom 마이그레이션(07 1.4·5.22, D-545). drizzle-kit snapshot에 없으므로 이후 generate가 지우지 않는다.
-- 순환 FK 2개(D-543): Drizzle references()로 두면 projects.ts ↔ copyright.ts, documents.ts ↔ plan-revisions.ts 파일 순환(no-circular)이 생기므로 여기서 붙인다.
ALTER TABLE "projects" ADD CONSTRAINT "projects_input_filter_dismissed_report_fk" FOREIGN KEY ("input_filter_dismissed_report_id") REFERENCES "copyright_reports"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_stale_source_plan_revision_fk" FOREIGN KEY ("stale_source_plan_revision_id") REFERENCES "plan_revisions"("id") ON DELETE RESTRICT;--> statement-breakpoint
-- INCLUDE 인덱스(D-544): drizzle-orm index 빌더에 INCLUDE가 없다.
CREATE INDEX "text_shingles_lookup_idx" ON "text_shingles" USING btree ("owner_id","hash") INCLUDE ("project_id","source_type","source_version_id","normalized_offset");
