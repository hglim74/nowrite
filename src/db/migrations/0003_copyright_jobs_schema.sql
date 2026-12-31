CREATE TABLE "approvals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"target_type" "approval_target" NOT NULL,
	"decision" "approval_decision" NOT NULL,
	"approver_id" uuid NOT NULL,
	"reason" text,
	"copyright_report_id" uuid,
	"document_id" uuid,
	"document_version_id" uuid,
	"episode_id" uuid,
	"episode_beats_version_id" uuid,
	"episode_version_id" uuid,
	"plan_revision_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approvals_document_ck" CHECK ("approvals"."target_type" <> 'document' OR ("approvals"."decision" IN ('approve','request_changes') AND "approvals"."document_id" IS NOT NULL AND "approvals"."document_version_id" IS NOT NULL AND "approvals"."episode_id" IS NULL AND "approvals"."plan_revision_id" IS NULL)),
	CONSTRAINT "approvals_document_report_ck" CHECK ("approvals"."target_type" <> 'document' OR "approvals"."decision" <> 'approve' OR "approvals"."copyright_report_id" IS NOT NULL),
	CONSTRAINT "approvals_episode_beats_ck" CHECK ("approvals"."target_type" <> 'episode_beats' OR ("approvals"."decision" = 'approve' AND "approvals"."episode_id" IS NOT NULL AND "approvals"."episode_beats_version_id" IS NOT NULL AND "approvals"."copyright_report_id" IS NULL)),
	CONSTRAINT "approvals_episode_ck" CHECK ("approvals"."target_type" <> 'episode' OR ("approvals"."decision" = 'approve' AND "approvals"."episode_id" IS NOT NULL AND "approvals"."episode_version_id" IS NOT NULL AND "approvals"."copyright_report_id" IS NOT NULL)),
	CONSTRAINT "approvals_plan_revision_ck" CHECK ("approvals"."target_type" <> 'plan_revision' OR ("approvals"."decision" IN ('approve','reject') AND "approvals"."plan_revision_id" IS NOT NULL AND "approvals"."copyright_report_id" IS NULL)),
	CONSTRAINT "approvals_reason_len_ck" CHECK ("approvals"."reason" IS NULL OR char_length("approvals"."reason") BETWEEN 1 AND 2000)
);
--> statement-breakpoint
CREATE TABLE "copyright_findings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"report_id" uuid NOT NULL,
	"item_code" "copyright_item_code" NOT NULL,
	"ordinal" integer NOT NULL,
	"verdict" "copyright_verdict" NOT NULL,
	"span_start" integer,
	"span_end" integer,
	"segment_index" integer,
	"segment_start" integer,
	"segment_end" integer,
	"section" text,
	"field" text,
	"excerpt" text,
	"unlocated" boolean DEFAULT false NOT NULL,
	"occurrences" integer DEFAULT 1 NOT NULL,
	"evidence" text NOT NULL,
	"comparison" jsonb,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "copyright_findings_span_pair_ck" CHECK (("copyright_findings"."span_start" IS NULL) = ("copyright_findings"."span_end" IS NULL)),
	CONSTRAINT "copyright_findings_span_order_ck" CHECK ("copyright_findings"."span_start" IS NULL OR "copyright_findings"."span_end" > "copyright_findings"."span_start"),
	CONSTRAINT "copyright_findings_unlocated_ck" CHECK ("copyright_findings"."unlocated" = ("copyright_findings"."span_start" IS NULL)),
	CONSTRAINT "copyright_findings_excerpt_len_ck" CHECK (char_length("copyright_findings"."excerpt") <= 200),
	CONSTRAINT "copyright_findings_evidence_len_ck" CHECK (char_length("copyright_findings"."evidence") BETWEEN 1 AND 1000),
	CONSTRAINT "copyright_findings_occurrences_ck" CHECK ("copyright_findings"."occurrences" >= 1)
);
--> statement-breakpoint
CREATE TABLE "copyright_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"target_type" "copyright_target_type" NOT NULL,
	"document_id" uuid,
	"document_type" "document_type",
	"document_version_id" uuid,
	"episode_id" uuid,
	"episode_number" integer,
	"episode_version_id" uuid,
	"project_settings_revision_id" uuid,
	"version_no" integer NOT NULL,
	"content_hash" text NOT NULL,
	"authorship" jsonb,
	"verdict" "copyright_verdict" NOT NULL,
	"items" jsonb NOT NULL,
	"finding_count_block" integer DEFAULT 0 NOT NULL,
	"finding_count_warn" integer DEFAULT 0 NOT NULL,
	"finding_count_note" integer DEFAULT 0 NOT NULL,
	"check_started_at" timestamp with time zone NOT NULL,
	"check_completed_at" timestamp with time zone NOT NULL,
	"engine" jsonb NOT NULL,
	"settings_snapshot" jsonb NOT NULL,
	"corpus_snapshot" jsonb NOT NULL,
	"external_plagiarism" jsonb DEFAULT '{"status":"not_checked","provider":"none"}'::jsonb NOT NULL,
	"job_id" uuid NOT NULL,
	"duration_ms" integer NOT NULL,
	"disclaimer_version" text NOT NULL,
	"report_hash" text NOT NULL,
	"prev_report_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "copyright_reports_document_ck" CHECK ("copyright_reports"."target_type" <> 'document' OR ("copyright_reports"."document_id" IS NOT NULL AND "copyright_reports"."document_type" IS NOT NULL AND "copyright_reports"."document_version_id" IS NOT NULL AND "copyright_reports"."episode_id" IS NULL AND "copyright_reports"."project_settings_revision_id" IS NULL)),
	CONSTRAINT "copyright_reports_episode_ck" CHECK ("copyright_reports"."target_type" <> 'episode' OR ("copyright_reports"."episode_id" IS NOT NULL AND "copyright_reports"."episode_number" IS NOT NULL AND "copyright_reports"."episode_version_id" IS NOT NULL AND "copyright_reports"."document_id" IS NULL AND "copyright_reports"."project_settings_revision_id" IS NULL)),
	CONSTRAINT "copyright_reports_project_input_ck" CHECK ("copyright_reports"."target_type" <> 'project_input' OR ("copyright_reports"."project_settings_revision_id" IS NOT NULL AND "copyright_reports"."document_id" IS NULL AND "copyright_reports"."episode_id" IS NULL)),
	CONSTRAINT "copyright_reports_items_ck" CHECK (jsonb_typeof("copyright_reports"."items") = 'array' AND jsonb_array_length("copyright_reports"."items") = 6),
	CONSTRAINT "copyright_reports_check_time_ck" CHECK ("copyright_reports"."check_completed_at" >= "copyright_reports"."check_started_at"),
	CONSTRAINT "copyright_reports_duration_ck" CHECK ("copyright_reports"."duration_ms" >= 0),
	CONSTRAINT "copyright_reports_block_count_ck" CHECK ("copyright_reports"."verdict" <> 'block' OR "copyright_reports"."finding_count_block" >= 1),
	CONSTRAINT "copyright_reports_content_hash_ck" CHECK ("copyright_reports"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "copyright_reports_report_hash_ck" CHECK ("copyright_reports"."report_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "copyright_reports_prev_report_hash_ck" CHECK ("copyright_reports"."prev_report_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "copyright_settings_history" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"warn_before" integer NOT NULL,
	"block_before" integer NOT NULL,
	"warn_after" integer NOT NULL,
	"block_after" integer NOT NULL,
	"changed_by" uuid NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "copyright_settings_history_after_range_ck" CHECK ("copyright_settings_history"."warn_after" BETWEEN 20 AND 200 AND "copyright_settings_history"."block_after" BETWEEN 21 AND 1000 AND "copyright_settings_history"."warn_after" < "copyright_settings_history"."block_after"),
	CONSTRAINT "copyright_settings_history_changed_ck" CHECK (("copyright_settings_history"."warn_before", "copyright_settings_history"."block_before") <> ("copyright_settings_history"."warn_after", "copyright_settings_history"."block_after"))
);
--> statement-breakpoint
CREATE TABLE "proper_noun_search_cache" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"normalized_name" text NOT NULL,
	"query" text NOT NULL,
	"results" jsonb NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "review_log_exports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"format" "export_format" NOT NULL,
	"filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"include_content" boolean DEFAULT false NOT NULL,
	"status" "export_status" DEFAULT 'pending' NOT NULL,
	"file_name" text,
	"file_path" text,
	"sha256" text,
	"bytes" bigint,
	"counts" jsonb,
	"completed_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"file_deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_log_exports_ready_ck" CHECK (("review_log_exports"."status" = 'ready') = ("review_log_exports"."file_path" IS NOT NULL AND "review_log_exports"."sha256" IS NOT NULL AND "review_log_exports"."completed_at" IS NOT NULL AND "review_log_exports"."expires_at" IS NOT NULL)),
	CONSTRAINT "review_log_exports_bytes_ck" CHECK ("review_log_exports"."bytes" IS NULL OR "review_log_exports"."bytes" <= 209715200),
	CONSTRAINT "review_log_exports_sha256_ck" CHECK ("review_log_exports"."sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "text_index_sources" (
	"source_version_id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"source_type" text_source_type NOT NULL,
	"document_id" uuid,
	"episode_id" uuid,
	"shingle_count" integer NOT NULL,
	"normalizer_version" text NOT NULL,
	"indexed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "text_index_sources_document_ck" CHECK (("text_index_sources"."source_type" = 'document') = ("text_index_sources"."document_id" IS NOT NULL)),
	CONSTRAINT "text_index_sources_episode_ck" CHECK (("text_index_sources"."source_type" = 'episode') = ("text_index_sources"."episode_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "text_shingles" (
	"source_version_id" uuid NOT NULL,
	"normalized_offset" integer NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"source_type" text_source_type NOT NULL,
	"hash" bigint NOT NULL,
	CONSTRAINT "text_shingles_pkey" PRIMARY KEY("source_version_id","normalized_offset")
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"type" "job_type" NOT NULL,
	"queue" "job_queue" NOT NULL,
	"status" "job_status" DEFAULT 'queued' NOT NULL,
	"target_type" "job_target_type" NOT NULL,
	"target_id" uuid NOT NULL,
	"parent_job_id" uuid,
	"payload" jsonb NOT NULL,
	"attempts_made" integer DEFAULT 0 NOT NULL,
	"progress" jsonb,
	"result" jsonb,
	"error" jsonb,
	"usage" jsonb,
	"cancel_requested_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "jobs_queue_ck" CHECK ("jobs"."queue" = CASE WHEN "jobs"."type" IN ('document_generation','beat_generation','episode_generation','plan_revision') THEN 'generation'::job_queue WHEN "jobs"."type" IN ('copyright_check','consistency_check','input_filter') THEN 'check'::job_queue ELSE 'maintenance'::job_queue END),
	CONSTRAINT "jobs_target_ck" CHECK (CASE WHEN "jobs"."type" = 'document_generation' THEN "jobs"."target_type" = 'document' WHEN "jobs"."type" = 'copyright_check' THEN "jobs"."target_type" IN ('document','episode') WHEN "jobs"."type" IN ('beat_generation','episode_generation','consistency_check','episode_summary','state_extraction') THEN "jobs"."target_type" = 'episode' WHEN "jobs"."type" = 'plan_revision' THEN "jobs"."target_type" = 'plan_revision' WHEN "jobs"."type" IN ('input_filter','review_log_export') THEN "jobs"."target_type" = 'project' WHEN "jobs"."type" IN ('text_index','embedding_index') THEN "jobs"."target_type" IN ('document_version','episode_version') ELSE false END),
	CONSTRAINT "jobs_finished_ck" CHECK (("jobs"."status" IN ('succeeded','failed','canceled')) = ("jobs"."finished_at" IS NOT NULL)),
	CONSTRAINT "jobs_started_ck" CHECK ("jobs"."status" = 'queued' OR "jobs"."started_at" IS NOT NULL OR "jobs"."status" = 'canceled'),
	CONSTRAINT "jobs_error_ck" CHECK ("jobs"."status" <> 'failed' OR "jobs"."error" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "plan_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"status" "plan_revision_status" NOT NULL,
	"kind" "plan_revision_kind" NOT NULL,
	"old_total" integer NOT NULL,
	"new_total" integer NOT NULL,
	"instruction" text,
	"locked_count_at_request" integer NOT NULL,
	"locked_count_at_approval" integer,
	"story_state_as_of" integer NOT NULL,
	"basis_arc_version_id" uuid NOT NULL,
	"basis_outline_version_id" uuid NOT NULL,
	"diff" jsonb,
	"selected_option_id" text,
	"reverts_revision_id" uuid,
	"result_arc_version_id" uuid,
	"result_outline_version_id" uuid,
	"job_id" uuid,
	"model" text,
	"input_filter_result" jsonb,
	"failure" jsonb,
	"approved_at" timestamp with time zone,
	"rejected_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_revisions_totals_ck" CHECK ("plan_revisions"."old_total" BETWEEN 1 AND 500 AND "plan_revisions"."new_total" BETWEEN 1 AND 500 AND "plan_revisions"."old_total" <> "plan_revisions"."new_total"),
	CONSTRAINT "plan_revisions_kind_ck" CHECK ("plan_revisions"."kind" = CASE WHEN "plan_revisions"."new_total" > "plan_revisions"."old_total" THEN 'extend'::plan_revision_kind ELSE 'shrink'::plan_revision_kind END),
	CONSTRAINT "plan_revisions_locked_request_ck" CHECK ("plan_revisions"."new_total" >= "plan_revisions"."locked_count_at_request"),
	CONSTRAINT "plan_revisions_locked_approval_ck" CHECK ("plan_revisions"."locked_count_at_approval" IS NULL OR "plan_revisions"."new_total" >= "plan_revisions"."locked_count_at_approval"),
	CONSTRAINT "plan_revisions_approved_ck" CHECK (("plan_revisions"."status" = 'approved') = ("plan_revisions"."approved_at" IS NOT NULL)),
	CONSTRAINT "plan_revisions_rejected_ck" CHECK (("plan_revisions"."status" = 'rejected') = ("plan_revisions"."rejected_at" IS NOT NULL)),
	CONSTRAINT "plan_revisions_failed_ck" CHECK (("plan_revisions"."status" = 'failed') = ("plan_revisions"."failed_at" IS NOT NULL AND "plan_revisions"."failure" IS NOT NULL)),
	CONSTRAINT "plan_revisions_diff_ck" CHECK ("plan_revisions"."status" = 'generating' OR "plan_revisions"."status" = 'failed' OR "plan_revisions"."diff" IS NOT NULL),
	CONSTRAINT "plan_revisions_revert_job_ck" CHECK ("plan_revisions"."reverts_revision_id" IS NULL OR "plan_revisions"."job_id" IS NULL),
	CONSTRAINT "plan_revisions_instruction_len_ck" CHECK (char_length("plan_revisions"."instruction") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_approver_id_users_id_fk" FOREIGN KEY ("approver_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_copyright_report_id_copyright_reports_id_fk" FOREIGN KEY ("copyright_report_id") REFERENCES "public"."copyright_reports"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_document_version_id_document_versions_id_fk" FOREIGN KEY ("document_version_id") REFERENCES "public"."document_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_episode_id_episodes_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_episode_beats_version_id_episode_beats_versions_id_fk" FOREIGN KEY ("episode_beats_version_id") REFERENCES "public"."episode_beats_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_episode_version_id_episode_versions_id_fk" FOREIGN KEY ("episode_version_id") REFERENCES "public"."episode_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_plan_revision_id_plan_revisions_id_fk" FOREIGN KEY ("plan_revision_id") REFERENCES "public"."plan_revisions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copyright_findings" ADD CONSTRAINT "copyright_findings_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copyright_findings" ADD CONSTRAINT "copyright_findings_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copyright_findings" ADD CONSTRAINT "copyright_findings_report_id_copyright_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."copyright_reports"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copyright_reports" ADD CONSTRAINT "copyright_reports_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copyright_reports" ADD CONSTRAINT "copyright_reports_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copyright_reports" ADD CONSTRAINT "copyright_reports_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copyright_reports" ADD CONSTRAINT "copyright_reports_document_version_id_document_versions_id_fk" FOREIGN KEY ("document_version_id") REFERENCES "public"."document_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copyright_reports" ADD CONSTRAINT "copyright_reports_episode_id_episodes_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copyright_reports" ADD CONSTRAINT "copyright_reports_episode_version_id_episode_versions_id_fk" FOREIGN KEY ("episode_version_id") REFERENCES "public"."episode_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copyright_reports" ADD CONSTRAINT "copyright_reports_project_settings_revision_id_project_settings_revisions_id_fk" FOREIGN KEY ("project_settings_revision_id") REFERENCES "public"."project_settings_revisions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copyright_reports" ADD CONSTRAINT "copyright_reports_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copyright_settings_history" ADD CONSTRAINT "copyright_settings_history_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copyright_settings_history" ADD CONSTRAINT "copyright_settings_history_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copyright_settings_history" ADD CONSTRAINT "copyright_settings_history_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proper_noun_search_cache" ADD CONSTRAINT "proper_noun_search_cache_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_log_exports" ADD CONSTRAINT "review_log_exports_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_log_exports" ADD CONSTRAINT "review_log_exports_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_log_exports" ADD CONSTRAINT "review_log_exports_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "text_index_sources" ADD CONSTRAINT "text_index_sources_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "text_index_sources" ADD CONSTRAINT "text_index_sources_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "text_index_sources" ADD CONSTRAINT "text_index_sources_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "text_index_sources" ADD CONSTRAINT "text_index_sources_episode_id_episodes_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "text_shingles" ADD CONSTRAINT "text_shingles_source_version_id_text_index_sources_source_version_id_fk" FOREIGN KEY ("source_version_id") REFERENCES "public"."text_index_sources"("source_version_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "text_shingles" ADD CONSTRAINT "text_shingles_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_parent_job_id_jobs_id_fk" FOREIGN KEY ("parent_job_id") REFERENCES "public"."jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_revisions" ADD CONSTRAINT "plan_revisions_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_revisions" ADD CONSTRAINT "plan_revisions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_revisions" ADD CONSTRAINT "plan_revisions_basis_arc_version_id_document_versions_id_fk" FOREIGN KEY ("basis_arc_version_id") REFERENCES "public"."document_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_revisions" ADD CONSTRAINT "plan_revisions_basis_outline_version_id_document_versions_id_fk" FOREIGN KEY ("basis_outline_version_id") REFERENCES "public"."document_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_revisions" ADD CONSTRAINT "plan_revisions_reverts_revision_id_plan_revisions_id_fk" FOREIGN KEY ("reverts_revision_id") REFERENCES "public"."plan_revisions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_revisions" ADD CONSTRAINT "plan_revisions_result_arc_version_id_document_versions_id_fk" FOREIGN KEY ("result_arc_version_id") REFERENCES "public"."document_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_revisions" ADD CONSTRAINT "plan_revisions_result_outline_version_id_document_versions_id_fk" FOREIGN KEY ("result_outline_version_id") REFERENCES "public"."document_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_revisions" ADD CONSTRAINT "plan_revisions_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approvals_project_idx" ON "approvals" USING btree ("project_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "approvals_document_idx" ON "approvals" USING btree ("document_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "approvals_report_idx" ON "approvals" USING btree ("copyright_report_id");--> statement-breakpoint
CREATE UNIQUE INDEX "approvals_episode_lock_uq" ON "approvals" USING btree ("episode_id") WHERE "approvals"."target_type" = 'episode';--> statement-breakpoint
CREATE UNIQUE INDEX "approvals_plan_revision_uq" ON "approvals" USING btree ("plan_revision_id") WHERE "approvals"."target_type" = 'plan_revision';--> statement-breakpoint
CREATE UNIQUE INDEX "copyright_findings_report_uq" ON "copyright_findings" USING btree ("report_id","ordinal");--> statement-breakpoint
CREATE INDEX "copyright_findings_project_item_idx" ON "copyright_findings" USING btree ("project_id","item_code","verdict");--> statement-breakpoint
CREATE INDEX "copyright_reports_doc_version_idx" ON "copyright_reports" USING btree ("document_version_id","created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "copyright_reports_ep_version_idx" ON "copyright_reports" USING btree ("episode_version_id","created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "copyright_reports_doc_block_idx" ON "copyright_reports" USING btree ("document_id","content_hash") WHERE "copyright_reports"."verdict" = 'block';--> statement-breakpoint
CREATE INDEX "copyright_reports_ep_block_idx" ON "copyright_reports" USING btree ("episode_id","content_hash") WHERE "copyright_reports"."verdict" = 'block';--> statement-breakpoint
CREATE INDEX "copyright_reports_project_idx" ON "copyright_reports" USING btree ("project_id","created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "copyright_reports_filter_idx" ON "copyright_reports" USING btree ("project_id","target_type","verdict","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "copyright_reports_doc_type_idx" ON "copyright_reports" USING btree ("project_id","document_type") WHERE "copyright_reports"."document_type" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "copyright_reports_ep_no_idx" ON "copyright_reports" USING btree ("project_id","episode_number") WHERE "copyright_reports"."episode_number" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "copyright_reports_input_idx" ON "copyright_reports" USING btree ("project_settings_revision_id","created_at" DESC NULLS FIRST) WHERE "copyright_reports"."target_type" = 'project_input';--> statement-breakpoint
CREATE UNIQUE INDEX "copyright_reports_report_hash_uq" ON "copyright_reports" USING btree ("report_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "copyright_reports_chain_head_uq" ON "copyright_reports" USING btree ("project_id") WHERE "copyright_reports"."prev_report_hash" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "copyright_reports_chain_prev_uq" ON "copyright_reports" USING btree ("prev_report_hash") WHERE "copyright_reports"."prev_report_hash" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "copyright_settings_history_project_idx" ON "copyright_settings_history" USING btree ("project_id","changed_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE UNIQUE INDEX "proper_noun_cache_uq" ON "proper_noun_search_cache" USING btree ("owner_id","provider","normalized_name","query");--> statement-breakpoint
CREATE INDEX "proper_noun_cache_expires_idx" ON "proper_noun_search_cache" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "review_log_exports_project_idx" ON "review_log_exports" USING btree ("project_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "review_log_exports_expiry_idx" ON "review_log_exports" USING btree ("expires_at") WHERE "review_log_exports"."file_deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "text_index_sources_owner_idx" ON "text_index_sources" USING btree ("owner_id","project_id","source_type");--> statement-breakpoint
CREATE INDEX "text_index_sources_document_idx" ON "text_index_sources" USING btree ("document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_active_target_uq" ON "jobs" USING btree ("target_type","target_id") WHERE "jobs"."status" IN ('queued','running') AND "jobs"."type" IN ('document_generation','beat_generation','episode_generation','copyright_check','plan_revision');--> statement-breakpoint
CREATE INDEX "jobs_target_active_idx" ON "jobs" USING btree ("target_type","target_id") WHERE "jobs"."status" IN ('queued','running');--> statement-breakpoint
CREATE INDEX "jobs_project_active_idx" ON "jobs" USING btree ("project_id") WHERE "jobs"."status" IN ('queued','running');--> statement-breakpoint
CREATE INDEX "jobs_reconcile_idx" ON "jobs" USING btree ("created_at") WHERE "jobs"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "jobs_running_idx" ON "jobs" USING btree ("started_at") WHERE "jobs"."status" = 'running';--> statement-breakpoint
CREATE INDEX "jobs_project_created_idx" ON "jobs" USING btree ("project_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE UNIQUE INDEX "plan_revisions_one_open_uq" ON "plan_revisions" USING btree ("project_id") WHERE "plan_revisions"."status" IN ('generating','proposed');--> statement-breakpoint
CREATE INDEX "plan_revisions_project_idx" ON "plan_revisions" USING btree ("project_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "plan_revisions_latest_approved_idx" ON "plan_revisions" USING btree ("project_id","approved_at" DESC NULLS FIRST) WHERE "plan_revisions"."status" = 'approved';--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consistency_check_results" ADD CONSTRAINT "consistency_check_results_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_beats_versions" ADD CONSTRAINT "episode_beats_versions_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_versions" ADD CONSTRAINT "episode_versions_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episodes" ADD CONSTRAINT "episodes_discarded_by_plan_revision_id_plan_revisions_id_fk" FOREIGN KEY ("discarded_by_plan_revision_id") REFERENCES "public"."plan_revisions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_summaries" ADD CONSTRAINT "episode_summaries_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE restrict ON UPDATE no action;