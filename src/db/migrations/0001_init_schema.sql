CREATE TYPE "public"."approval_decision" AS ENUM('approve', 'request_changes', 'reject');--> statement-breakpoint
CREATE TYPE "public"."approval_target" AS ENUM('document', 'episode_beats', 'episode', 'plan_revision');--> statement-breakpoint
CREATE TYPE "public"."beats_version_source" AS ENUM('ai_generate', 'human_edit');--> statement-breakpoint
CREATE TYPE "public"."character_role" AS ENUM('main', 'supporting');--> statement-breakpoint
CREATE TYPE "public"."consistency_status" AS ENUM('clean', 'issues_found');--> statement-breakpoint
CREATE TYPE "public"."copyright_item_code" AS ENUM('input_filter', 'proper_noun', 'plot_similarity', 'text_similarity', 'quotation', 'trademark_person');--> statement-breakpoint
CREATE TYPE "public"."copyright_target_type" AS ENUM('document', 'episode', 'project_input');--> statement-breakpoint
CREATE TYPE "public"."copyright_verdict" AS ENUM('pass', 'warn', 'block');--> statement-breakpoint
CREATE TYPE "public"."created_by" AS ENUM('ai', 'human');--> statement-breakpoint
CREATE TYPE "public"."dictionary_entry_kind" AS ENUM('person', 'place', 'organization', 'ability', 'item', 'event', 'other');--> statement-breakpoint
CREATE TYPE "public"."document_status" AS ENUM('draft', 'copyright_check', 'in_review', 'approved', 'blocked', 'stale');--> statement-breakpoint
CREATE TYPE "public"."document_type" AS ENUM('project_brief', 'worldbuilding', 'characters', 'arc_structure', 'episode_outline', 'style_guide');--> statement-breakpoint
CREATE TYPE "public"."document_version_source" AS ENUM('ai_generate', 'ai_revise', 'human_edit', 'revert');--> statement-breakpoint
CREATE TYPE "public"."episode_status" AS ENUM('pending', 'beats_draft', 'beats_approved', 'generating', 'checking', 'in_review', 'editing', 'blocked', 'locked', 'discarded');--> statement-breakpoint
CREATE TYPE "public"."episode_version_source" AS ENUM('ai_generate', 'ai_regenerate_full', 'ai_regenerate_beat', 'human_edit', 'revert');--> statement-breakpoint
CREATE TYPE "public"."export_format" AS ENUM('json', 'csv');--> statement-breakpoint
CREATE TYPE "public"."export_status" AS ENUM('pending', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."genre_template" AS ENUM('romance_fantasy', 'modern_fantasy', 'wuxia', 'fantasy');--> statement-breakpoint
CREATE TYPE "public"."job_queue" AS ENUM('generation', 'check', 'maintenance');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('queued', 'running', 'succeeded', 'failed', 'canceled');--> statement-breakpoint
CREATE TYPE "public"."job_target_type" AS ENUM('project', 'document', 'document_version', 'episode', 'episode_version', 'plan_revision');--> statement-breakpoint
CREATE TYPE "public"."job_type" AS ENUM('document_generation', 'beat_generation', 'episode_generation', 'plan_revision', 'copyright_check', 'consistency_check', 'input_filter', 'episode_summary', 'state_extraction', 'text_index', 'embedding_index', 'review_log_export');--> statement-breakpoint
CREATE TYPE "public"."plan_revision_kind" AS ENUM('extend', 'shrink');--> statement-breakpoint
CREATE TYPE "public"."plan_revision_status" AS ENUM('generating', 'proposed', 'approved', 'rejected', 'failed');--> statement-breakpoint
CREATE TYPE "public"."stale_reason" AS ENUM('upstream_changed', 'project_settings_changed', 'plan_revision');--> statement-breakpoint
CREATE TYPE "public"."text_source_type" AS ENUM('document', 'episode');--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ip" "inet",
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_hash_ck" CHECK ("sessions"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "sessions_user_agent_len_ck" CHECK (char_length("sessions"."user_agent") <= 500)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"login_id" text NOT NULL,
	"password_hash" text NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_login_id_ck" CHECK (char_length("users"."login_id") BETWEEN 3 AND 50 AND "users"."login_id" ~ '^[a-z0-9_.-]+$')
);
--> statement-breakpoint
CREATE TABLE "document_chunks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"document_version_id" uuid NOT NULL,
	"document_type" "document_type" NOT NULL,
	"chunk_index" integer NOT NULL,
	"section" text NOT NULL,
	"start_offset" integer NOT NULL,
	"end_offset" integer NOT NULL,
	"content" text NOT NULL,
	"embedding" vector(384) NOT NULL,
	"embedding_model" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_chunks_content_len_ck" CHECK (char_length("document_chunks"."content") BETWEEN 1 AND 600),
	CONSTRAINT "document_chunks_offset_ck" CHECK ("document_chunks"."start_offset" >= 0 AND "document_chunks"."end_offset" > "document_chunks"."start_offset")
);
--> statement-breakpoint
CREATE TABLE "document_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"document_type" "document_type" NOT NULL,
	"version_no" integer NOT NULL,
	"content" text NOT NULL,
	"content_hash" text NOT NULL,
	"char_count" integer NOT NULL,
	"created_by" "created_by" NOT NULL,
	"source" "document_version_source" NOT NULL,
	"instruction" text,
	"reverted_from_version_id" uuid,
	"basis_snapshot" jsonb,
	"job_id" uuid,
	"model" text,
	"structure_warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"input_filter_result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_versions_id_doc_uq" UNIQUE("id","document_id"),
	CONSTRAINT "document_versions_content_len_ck" CHECK (char_length("document_versions"."content") <= 200000),
	CONSTRAINT "document_versions_instruction_len_ck" CHECK (char_length("document_versions"."instruction") <= 4000),
	CONSTRAINT "document_versions_version_no_ck" CHECK ("document_versions"."version_no" >= 1),
	CONSTRAINT "document_versions_char_count_ck" CHECK ("document_versions"."char_count" >= 0),
	CONSTRAINT "document_versions_hash_ck" CHECK ("document_versions"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "document_versions_revert_ck" CHECK (("document_versions"."source" = 'revert') = ("document_versions"."reverted_from_version_id" IS NOT NULL)),
	CONSTRAINT "document_versions_ai_created_by_ck" CHECK ("document_versions"."source" NOT IN ('ai_generate','ai_revise') OR "document_versions"."created_by" = 'ai'),
	CONSTRAINT "document_versions_human_created_by_ck" CHECK ("document_versions"."source" <> 'human_edit' OR "document_versions"."created_by" = 'human'),
	CONSTRAINT "document_versions_job_id_ck" CHECK ("document_versions"."source" NOT IN ('ai_generate','ai_revise') OR "document_versions"."job_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"type" "document_type" NOT NULL,
	"status" "document_status" DEFAULT 'draft' NOT NULL,
	"current_version_id" uuid,
	"approved_version_id" uuid,
	"approved_content_hash" text,
	"basis" jsonb,
	"check_entry" "document_status",
	"stale_reason" "stale_reason",
	"stale_source_document_type" "document_type",
	"stale_source_plan_revision_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documents_check_entry_ck" CHECK ("documents"."check_entry" IS NULL OR "documents"."check_entry" IN ('draft','stale')),
	CONSTRAINT "documents_check_entry_required_ck" CHECK ("documents"."status" <> 'copyright_check' OR "documents"."check_entry" IS NOT NULL),
	CONSTRAINT "documents_approved_current_ck" CHECK ("documents"."status" NOT IN ('approved','stale') OR ("documents"."approved_version_id" IS NOT NULL AND "documents"."current_version_id" = "documents"."approved_version_id")),
	CONSTRAINT "documents_approved_pair_ck" CHECK (("documents"."approved_version_id" IS NULL) = ("documents"."approved_content_hash" IS NULL)),
	CONSTRAINT "documents_approved_content_hash_ck" CHECK ("documents"."approved_content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "documents_stale_reason_ck" CHECK ("documents"."status" <> 'stale' OR "documents"."stale_reason" IS NOT NULL),
	CONSTRAINT "documents_stale_source_document_ck" CHECK (COALESCE("documents"."stale_reason" = 'upstream_changed', false) = ("documents"."stale_source_document_type" IS NOT NULL)),
	CONSTRAINT "documents_stale_source_plan_revision_ck" CHECK (COALESCE("documents"."stale_reason" = 'plan_revision', false) = ("documents"."stale_source_plan_revision_id" IS NOT NULL)),
	CONSTRAINT "documents_current_version_required_ck" CHECK ("documents"."status" NOT IN ('copyright_check','in_review','approved','blocked','stale') OR "documents"."current_version_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "project_settings_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"rev" integer NOT NULL,
	"title" text NOT NULL,
	"genre_template" "genre_template" NOT NULL,
	"keywords" text[] NOT NULL,
	"forbidden_elements" text[] NOT NULL,
	"idea_memo" text NOT NULL,
	"input_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_settings_revisions_input_hash_ck" CHECK ("project_settings_revisions"."input_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "project_settings_revisions_rev_ck" CHECK ("project_settings_revisions"."rev" >= 1)
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" text NOT NULL,
	"genre_template" "genre_template" NOT NULL,
	"keywords" text[] NOT NULL,
	"forbidden_elements" text[] DEFAULT '{}'::text[] NOT NULL,
	"idea_memo" text DEFAULT '' NOT NULL,
	"total_episodes" integer DEFAULT 100 NOT NULL,
	"chars_per_episode_min" integer DEFAULT 5000 NOT NULL,
	"chars_per_episode_max" integer DEFAULT 6000 NOT NULL,
	"length_tolerance" integer DEFAULT 10 NOT NULL,
	"copyright_text_warn_chars" integer NOT NULL,
	"copyright_text_block_chars" integer NOT NULL,
	"settings_rev" integer DEFAULT 1 NOT NULL,
	"input_filter_dismissed_report_id" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_title_ck" CHECK (char_length("projects"."title") BETWEEN 1 AND 100),
	CONSTRAINT "projects_idea_memo_ck" CHECK (char_length("projects"."idea_memo") <= 2000),
	CONSTRAINT "projects_keywords_ck" CHECK (cardinality("projects"."keywords") BETWEEN 1 AND 10),
	CONSTRAINT "projects_forbidden_elements_ck" CHECK (cardinality("projects"."forbidden_elements") <= 30),
	CONSTRAINT "projects_total_episodes_ck" CHECK ("projects"."total_episodes" BETWEEN 1 AND 500),
	CONSTRAINT "projects_chars_per_episode_ck" CHECK ("projects"."chars_per_episode_min" BETWEEN 1000 AND 20000 AND "projects"."chars_per_episode_max" BETWEEN 1000 AND 20000 AND "projects"."chars_per_episode_min" <= "projects"."chars_per_episode_max"),
	CONSTRAINT "projects_length_tolerance_ck" CHECK ("projects"."length_tolerance" BETWEEN 0 AND 30),
	CONSTRAINT "projects_copyright_chars_ck" CHECK ("projects"."copyright_text_warn_chars" BETWEEN 20 AND 200 AND "projects"."copyright_text_block_chars" BETWEEN 21 AND 1000 AND "projects"."copyright_text_warn_chars" < "projects"."copyright_text_block_chars"),
	CONSTRAINT "projects_settings_rev_ck" CHECK ("projects"."settings_rev" >= 1)
);
--> statement-breakpoint
CREATE TABLE "dictionary_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"kind" "dictionary_entry_kind" NOT NULL,
	"role" character_role,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"normalized_aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"attributes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"source_document_type" "document_type" NOT NULL,
	"source_version_id" uuid NOT NULL,
	"source_section" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dictionary_entries_source_document_type_ck" CHECK ("dictionary_entries"."source_document_type" IN ('worldbuilding','characters')),
	CONSTRAINT "dictionary_entries_role_ck" CHECK ("dictionary_entries"."role" IS NULL OR ("dictionary_entries"."kind" = 'person' AND "dictionary_entries"."source_document_type" = 'characters')),
	CONSTRAINT "dictionary_entries_name_len_ck" CHECK (char_length("dictionary_entries"."name") BETWEEN 1 AND 100),
	CONSTRAINT "dictionary_entries_description_len_ck" CHECK (char_length("dictionary_entries"."description") <= 2000),
	CONSTRAINT "dictionary_entries_aliases_ck" CHECK (cardinality("dictionary_entries"."aliases") <= 20),
	CONSTRAINT "dictionary_entries_normalized_aliases_ck" CHECK (cardinality("dictionary_entries"."aliases") = cardinality("dictionary_entries"."normalized_aliases"))
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_document_version_id_document_versions_id_fk" FOREIGN KEY ("document_version_id") REFERENCES "public"."document_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_reverted_from_version_id_document_versions_id_fk" FOREIGN KEY ("reverted_from_version_id") REFERENCES "public"."document_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_current_version_fk" FOREIGN KEY ("current_version_id","id") REFERENCES "public"."document_versions"("id","document_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_approved_version_fk" FOREIGN KEY ("approved_version_id","id") REFERENCES "public"."document_versions"("id","document_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_settings_revisions" ADD CONSTRAINT "project_settings_revisions_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_settings_revisions" ADD CONSTRAINT "project_settings_revisions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dictionary_entries" ADD CONSTRAINT "dictionary_entries_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dictionary_entries" ADD CONSTRAINT "dictionary_entries_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dictionary_entries" ADD CONSTRAINT "dictionary_entries_source_version_id_document_versions_id_fk" FOREIGN KEY ("source_version_id") REFERENCES "public"."document_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_token_hash_uq" ON "sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "sessions_expires_at_idx" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "users_login_id_uq" ON "users" USING btree ("login_id");--> statement-breakpoint
CREATE INDEX "document_chunks_version_idx" ON "document_chunks" USING btree ("document_version_id","chunk_index");--> statement-breakpoint
CREATE INDEX "document_chunks_project_idx" ON "document_chunks" USING btree ("project_id","document_type");--> statement-breakpoint
CREATE INDEX "document_chunks_owner_idx" ON "document_chunks" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "document_chunks_embedding_hnsw" ON "document_chunks" USING hnsw ("embedding" vector_cosine_ops) WITH (m=16,ef_construction=64);--> statement-breakpoint
CREATE UNIQUE INDEX "document_versions_doc_no_uq" ON "document_versions" USING btree ("document_id","version_no");--> statement-breakpoint
CREATE INDEX "document_versions_hash_idx" ON "document_versions" USING btree ("document_id","content_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "documents_project_type_uq" ON "documents" USING btree ("project_id","type");--> statement-breakpoint
CREATE INDEX "documents_project_status_idx" ON "documents" USING btree ("project_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "project_settings_revisions_uq" ON "project_settings_revisions" USING btree ("project_id","rev");--> statement-breakpoint
CREATE INDEX "projects_owner_list_idx" ON "projects" USING btree ("owner_id","archived_at","updated_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "dictionary_entries_project_name_idx" ON "dictionary_entries" USING btree ("project_id","normalized_name");--> statement-breakpoint
CREATE INDEX "dictionary_entries_aliases_gin" ON "dictionary_entries" USING gin ("normalized_aliases");--> statement-breakpoint
CREATE INDEX "dictionary_entries_name_trgm" ON "dictionary_entries" USING gin ("normalized_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "dictionary_entries_desc_trgm" ON "dictionary_entries" USING gin ("description" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "dictionary_entries_source_idx" ON "dictionary_entries" USING btree ("project_id","source_document_type");