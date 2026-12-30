CREATE TABLE "consistency_check_results" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"episode_id" uuid NOT NULL,
	"episode_version_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"status" "consistency_status" NOT NULL,
	"count_high" integer DEFAULT 0 NOT NULL,
	"count_medium" integer DEFAULT 0 NOT NULL,
	"count_low" integer DEFAULT 0 NOT NULL,
	"truncated" boolean DEFAULT false NOT NULL,
	"model" text NOT NULL,
	"story_state_as_of" integer NOT NULL,
	"findings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "consistency_check_results_findings_ck" CHECK (jsonb_typeof("consistency_check_results"."findings") = 'array' AND jsonb_array_length("consistency_check_results"."findings") <= 30),
	CONSTRAINT "consistency_check_results_clean_ck" CHECK (("consistency_check_results"."status" = 'clean') = (jsonb_array_length("consistency_check_results"."findings") = 0)),
	CONSTRAINT "consistency_check_results_counts_ck" CHECK ("consistency_check_results"."count_high" + "consistency_check_results"."count_medium" + "consistency_check_results"."count_low" = jsonb_array_length("consistency_check_results"."findings")),
	CONSTRAINT "consistency_check_results_story_state_as_of_ck" CHECK ("consistency_check_results"."story_state_as_of" >= 0)
);
--> statement-breakpoint
CREATE TABLE "episode_beats_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"episode_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"beats" jsonb NOT NULL,
	"beat_count" smallint NOT NULL,
	"content_hash" text NOT NULL,
	"created_by" "created_by" NOT NULL,
	"source" "beats_version_source" NOT NULL,
	"instruction" text,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"basis_snapshot" jsonb,
	"job_id" uuid,
	"model" text,
	"input_filter_result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "episode_beats_versions_id_ep_uq" UNIQUE("id","episode_id"),
	CONSTRAINT "episode_beats_versions_beat_count_ck" CHECK ("episode_beats_versions"."beat_count" BETWEEN 1 AND 10),
	CONSTRAINT "episode_beats_versions_beats_ck" CHECK (jsonb_typeof("episode_beats_versions"."beats") = 'array' AND jsonb_array_length("episode_beats_versions"."beats") = "episode_beats_versions"."beat_count"),
	CONSTRAINT "episode_beats_versions_ai_created_by_ck" CHECK ("episode_beats_versions"."source" <> 'ai_generate' OR "episode_beats_versions"."created_by" = 'ai'),
	CONSTRAINT "episode_beats_versions_job_id_ck" CHECK ("episode_beats_versions"."source" <> 'ai_generate' OR "episode_beats_versions"."job_id" IS NOT NULL),
	CONSTRAINT "episode_beats_versions_human_created_by_ck" CHECK ("episode_beats_versions"."source" <> 'human_edit' OR "episode_beats_versions"."created_by" = 'human'),
	CONSTRAINT "episode_beats_versions_hash_ck" CHECK ("episode_beats_versions"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "episode_beats_versions_instruction_len_ck" CHECK (char_length("episode_beats_versions"."instruction") <= 4000),
	CONSTRAINT "episode_beats_versions_version_no_ck" CHECK ("episode_beats_versions"."version_no" >= 1)
);
--> statement-breakpoint
CREATE TABLE "episode_chunks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"episode_id" uuid NOT NULL,
	"episode_version_id" uuid NOT NULL,
	"episode_number" integer NOT NULL,
	"chunk_index" integer NOT NULL,
	"segment_index" smallint NOT NULL,
	"start_offset" integer NOT NULL,
	"end_offset" integer NOT NULL,
	"content" text NOT NULL,
	"embedding" vector(384) NOT NULL,
	"embedding_model" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "episode_chunks_content_len_ck" CHECK (char_length("episode_chunks"."content") BETWEEN 1 AND 600),
	CONSTRAINT "episode_chunks_offset_ck" CHECK ("episode_chunks"."start_offset" >= 0 AND "episode_chunks"."end_offset" > "episode_chunks"."start_offset")
);
--> statement-breakpoint
CREATE TABLE "episode_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"episode_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"beats_version_id" uuid NOT NULL,
	"segments" text[] NOT NULL,
	"body" text NOT NULL,
	"content_hash" text NOT NULL,
	"char_count" integer NOT NULL,
	"segment_char_counts" integer[] NOT NULL,
	"length_result" jsonb NOT NULL,
	"created_by" "created_by" NOT NULL,
	"source" "episode_version_source" NOT NULL,
	"beat_index" smallint,
	"instruction" text,
	"beat_targets" integer[],
	"basis_snapshot" jsonb,
	"context_manifest" jsonb,
	"length_adjustments" jsonb,
	"reverted_from_version_id" uuid,
	"job_id" uuid,
	"model" text,
	"input_filter_result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "episode_versions_id_ep_uq" UNIQUE("id","episode_id"),
	CONSTRAINT "episode_versions_body_len_ck" CHECK (char_length("episode_versions"."body") <= 30000),
	CONSTRAINT "episode_versions_version_no_ck" CHECK ("episode_versions"."version_no" >= 1),
	CONSTRAINT "episode_versions_segments_ck" CHECK (cardinality("episode_versions"."segments") BETWEEN 1 AND 10),
	CONSTRAINT "episode_versions_segment_char_counts_ck" CHECK (cardinality("episode_versions"."segments") = cardinality("episode_versions"."segment_char_counts")),
	CONSTRAINT "episode_versions_beat_index_ck" CHECK (("episode_versions"."source" = 'ai_regenerate_beat') = ("episode_versions"."beat_index" IS NOT NULL)),
	CONSTRAINT "episode_versions_beat_index_range_ck" CHECK ("episode_versions"."beat_index" IS NULL OR "episode_versions"."beat_index" BETWEEN 1 AND cardinality("episode_versions"."segments")),
	CONSTRAINT "episode_versions_revert_ck" CHECK (("episode_versions"."source" = 'revert') = ("episode_versions"."reverted_from_version_id" IS NOT NULL)),
	CONSTRAINT "episode_versions_ai_created_by_ck" CHECK ("episode_versions"."source" NOT IN ('ai_generate','ai_regenerate_full','ai_regenerate_beat') OR "episode_versions"."created_by" = 'ai'),
	CONSTRAINT "episode_versions_job_id_ck" CHECK ("episode_versions"."source" NOT IN ('ai_generate','ai_regenerate_full','ai_regenerate_beat') OR "episode_versions"."job_id" IS NOT NULL),
	CONSTRAINT "episode_versions_human_created_by_ck" CHECK ("episode_versions"."source" <> 'human_edit' OR "episode_versions"."created_by" = 'human'),
	CONSTRAINT "episode_versions_hash_ck" CHECK ("episode_versions"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "episode_versions_char_count_ck" CHECK ("episode_versions"."char_count" >= 0),
	CONSTRAINT "episode_versions_instruction_len_ck" CHECK (char_length("episode_versions"."instruction") <= 4000)
);
--> statement-breakpoint
CREATE TABLE "episodes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"status" "episode_status" DEFAULT 'pending' NOT NULL,
	"pre_job_status" "episode_status",
	"current_beats_version_id" uuid,
	"current_version_id" uuid,
	"locked_version_id" uuid,
	"locked_at" timestamp with time zone,
	"reset_reason" jsonb,
	"discarded_at" timestamp with time zone,
	"discarded_by_plan_revision_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "episodes_number_ck" CHECK ("episodes"."number" >= 1),
	CONSTRAINT "episodes_locked_ck" CHECK (("episodes"."status" = 'locked') = ("episodes"."locked_at" IS NOT NULL AND "episodes"."locked_version_id" IS NOT NULL)),
	CONSTRAINT "episodes_locked_current_ck" CHECK ("episodes"."status" <> 'locked' OR "episodes"."locked_version_id" = "episodes"."current_version_id"),
	CONSTRAINT "episodes_generating_ck" CHECK (("episodes"."status" = 'generating') = ("episodes"."pre_job_status" IS NOT NULL)),
	CONSTRAINT "episodes_pre_job_status_ck" CHECK ("episodes"."pre_job_status" IS NULL OR "episodes"."pre_job_status" IN ('beats_approved','in_review','editing','blocked')),
	CONSTRAINT "episodes_discarded_ck" CHECK (("episodes"."status" = 'discarded') = ("episodes"."discarded_at" IS NOT NULL)),
	CONSTRAINT "episodes_pending_versions_ck" CHECK ("episodes"."status" <> 'pending' OR ("episodes"."current_beats_version_id" IS NULL AND "episodes"."current_version_id" IS NULL)),
	CONSTRAINT "episodes_beats_required_ck" CHECK ("episodes"."status" = 'pending' OR "episodes"."current_beats_version_id" IS NOT NULL),
	CONSTRAINT "episodes_current_version_required_ck" CHECK ("episodes"."status" NOT IN ('checking','in_review','editing','blocked','locked') OR "episodes"."current_version_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "episode_summaries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"episode_id" uuid NOT NULL,
	"episode_number" integer NOT NULL,
	"episode_version_id" uuid NOT NULL,
	"headline" text NOT NULL,
	"summary" text NOT NULL,
	"state_delta" jsonb NOT NULL,
	"model" text NOT NULL,
	"job_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "episode_summaries_headline_len_ck" CHECK (char_length("episode_summaries"."headline") BETWEEN 1 AND 80),
	CONSTRAINT "episode_summaries_summary_len_ck" CHECK (char_length("episode_summaries"."summary") BETWEEN 300 AND 600),
	CONSTRAINT "episode_summaries_state_delta_len_ck" CHECK (char_length("episode_summaries"."state_delta"::text) <= 20000)
);
--> statement-breakpoint
CREATE TABLE "story_states" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"as_of_episode" integer NOT NULL,
	"source_summary_id" uuid NOT NULL,
	"characters" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"facts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"foreshadowing" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"timeline" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_fact_no" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "story_states_as_of_episode_ck" CHECK ("story_states"."as_of_episode" >= 1),
	CONSTRAINT "story_states_last_fact_no_ck" CHECK ("story_states"."last_fact_no" >= 0),
	CONSTRAINT "story_states_size_ck" CHECK (char_length("story_states"."characters"::text) + char_length("story_states"."facts"::text) + char_length("story_states"."foreshadowing"::text) <= 1000000)
);
--> statement-breakpoint
ALTER TABLE "consistency_check_results" ADD CONSTRAINT "consistency_check_results_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consistency_check_results" ADD CONSTRAINT "consistency_check_results_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consistency_check_results" ADD CONSTRAINT "consistency_check_results_episode_id_episodes_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consistency_check_results" ADD CONSTRAINT "consistency_check_results_episode_version_id_episode_versions_id_fk" FOREIGN KEY ("episode_version_id") REFERENCES "public"."episode_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_beats_versions" ADD CONSTRAINT "episode_beats_versions_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_beats_versions" ADD CONSTRAINT "episode_beats_versions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_beats_versions" ADD CONSTRAINT "episode_beats_versions_episode_id_episodes_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_chunks" ADD CONSTRAINT "episode_chunks_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_chunks" ADD CONSTRAINT "episode_chunks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_chunks" ADD CONSTRAINT "episode_chunks_episode_id_episodes_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_chunks" ADD CONSTRAINT "episode_chunks_episode_version_id_episode_versions_id_fk" FOREIGN KEY ("episode_version_id") REFERENCES "public"."episode_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_versions" ADD CONSTRAINT "episode_versions_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_versions" ADD CONSTRAINT "episode_versions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_versions" ADD CONSTRAINT "episode_versions_episode_id_episodes_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_versions" ADD CONSTRAINT "episode_versions_reverted_from_version_id_episode_versions_id_fk" FOREIGN KEY ("reverted_from_version_id") REFERENCES "public"."episode_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_versions" ADD CONSTRAINT "episode_versions_beats_version_fk" FOREIGN KEY ("beats_version_id","episode_id") REFERENCES "public"."episode_beats_versions"("id","episode_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episodes" ADD CONSTRAINT "episodes_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episodes" ADD CONSTRAINT "episodes_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episodes" ADD CONSTRAINT "episodes_current_beats_version_fk" FOREIGN KEY ("current_beats_version_id","id") REFERENCES "public"."episode_beats_versions"("id","episode_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episodes" ADD CONSTRAINT "episodes_current_version_fk" FOREIGN KEY ("current_version_id","id") REFERENCES "public"."episode_versions"("id","episode_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episodes" ADD CONSTRAINT "episodes_locked_version_fk" FOREIGN KEY ("locked_version_id","id") REFERENCES "public"."episode_versions"("id","episode_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_summaries" ADD CONSTRAINT "episode_summaries_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_summaries" ADD CONSTRAINT "episode_summaries_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_summaries" ADD CONSTRAINT "episode_summaries_episode_id_episodes_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_summaries" ADD CONSTRAINT "episode_summaries_episode_version_id_episode_versions_id_fk" FOREIGN KEY ("episode_version_id") REFERENCES "public"."episode_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_states" ADD CONSTRAINT "story_states_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_states" ADD CONSTRAINT "story_states_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_states" ADD CONSTRAINT "story_states_source_summary_id_episode_summaries_id_fk" FOREIGN KEY ("source_summary_id") REFERENCES "public"."episode_summaries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "consistency_results_version_idx" ON "consistency_check_results" USING btree ("episode_version_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "consistency_results_project_idx" ON "consistency_check_results" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "episode_beats_versions_ep_no_uq" ON "episode_beats_versions" USING btree ("episode_id","version_no");--> statement-breakpoint
CREATE INDEX "episode_chunks_version_idx" ON "episode_chunks" USING btree ("episode_version_id","chunk_index");--> statement-breakpoint
CREATE INDEX "episode_chunks_owner_idx" ON "episode_chunks" USING btree ("owner_id","project_id");--> statement-breakpoint
CREATE INDEX "episode_chunks_embedding_hnsw" ON "episode_chunks" USING hnsw ("embedding" vector_cosine_ops) WITH (m=16,ef_construction=64);--> statement-breakpoint
CREATE UNIQUE INDEX "episode_versions_ep_no_uq" ON "episode_versions" USING btree ("episode_id","version_no");--> statement-breakpoint
CREATE INDEX "episode_versions_hash_idx" ON "episode_versions" USING btree ("episode_id","content_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "episodes_project_number_active_uq" ON "episodes" USING btree ("project_id","number") WHERE "episodes"."status" <> 'discarded';--> statement-breakpoint
CREATE UNIQUE INDEX "episodes_one_in_progress_uq" ON "episodes" USING btree ("project_id") WHERE "episodes"."status" NOT IN ('pending','locked','discarded');--> statement-breakpoint
CREATE INDEX "episodes_project_status_idx" ON "episodes" USING btree ("project_id","status");--> statement-breakpoint
CREATE INDEX "episodes_project_number_idx" ON "episodes" USING btree ("project_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "episode_summaries_episode_uq" ON "episode_summaries" USING btree ("episode_id");--> statement-breakpoint
CREATE UNIQUE INDEX "episode_summaries_project_no_uq" ON "episode_summaries" USING btree ("project_id","episode_number");--> statement-breakpoint
CREATE UNIQUE INDEX "story_states_project_asof_uq" ON "story_states" USING btree ("project_id","as_of_episode");--> statement-breakpoint
CREATE UNIQUE INDEX "story_states_summary_uq" ON "story_states" USING btree ("source_summary_id");