-- T-105 custom 마이그레이션 A(07 9.1·9.3·9.6, D-94·D-51·D-39). 트리거·함수는 drizzle-kit snapshot에 없어 이후 generate가 지우지 않는다.
-- plan_revisions_guard·approvals_gate_check(07 9.2·9.4)는 T-105 B 마이그레이션이 추가한다.
CREATE FUNCTION forbid_update_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'append_only_table', DETAIL = TG_TABLE_NAME || ':' || TG_OP;
END $$;--> statement-breakpoint
-- 07 1.3 append-only 11개(06 FR-471 필수 4개 + 버전·검사 결과·요약·스냅샷, D-94)
CREATE TRIGGER copyright_reports_append_only BEFORE UPDATE OR DELETE ON copyright_reports
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();--> statement-breakpoint
CREATE TRIGGER copyright_findings_append_only BEFORE UPDATE OR DELETE ON copyright_findings
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();--> statement-breakpoint
CREATE TRIGGER approvals_append_only BEFORE UPDATE OR DELETE ON approvals
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();--> statement-breakpoint
CREATE TRIGGER copyright_settings_history_append_only BEFORE UPDATE OR DELETE ON copyright_settings_history
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();--> statement-breakpoint
CREATE TRIGGER document_versions_append_only BEFORE UPDATE OR DELETE ON document_versions
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();--> statement-breakpoint
CREATE TRIGGER episode_beats_versions_append_only BEFORE UPDATE OR DELETE ON episode_beats_versions
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();--> statement-breakpoint
CREATE TRIGGER episode_versions_append_only BEFORE UPDATE OR DELETE ON episode_versions
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();--> statement-breakpoint
CREATE TRIGGER consistency_check_results_append_only BEFORE UPDATE OR DELETE ON consistency_check_results
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();--> statement-breakpoint
CREATE TRIGGER episode_summaries_append_only BEFORE UPDATE OR DELETE ON episode_summaries
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();--> statement-breakpoint
CREATE TRIGGER story_states_append_only BEFORE UPDATE OR DELETE ON story_states
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();--> statement-breakpoint
CREATE TRIGGER project_settings_revisions_append_only BEFORE UPDATE OR DELETE ON project_settings_revisions
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();--> statement-breakpoint
-- 물리 삭제 금지(D-51)
CREATE FUNCTION forbid_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'delete_forbidden', DETAIL = TG_TABLE_NAME;
END $$;--> statement-breakpoint
CREATE TRIGGER projects_no_delete BEFORE DELETE ON projects FOR EACH ROW EXECUTE FUNCTION forbid_delete();--> statement-breakpoint
CREATE TRIGGER documents_no_delete BEFORE DELETE ON documents FOR EACH ROW EXECUTE FUNCTION forbid_delete();--> statement-breakpoint
-- 회차는 pending만 삭제(D-39)
CREATE FUNCTION episodes_delete_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'delete_forbidden', DETAIL = 'episodes:' || OLD.status;
  END IF;
  RETURN OLD;
END $$;--> statement-breakpoint
CREATE TRIGGER episodes_delete_guard BEFORE DELETE ON episodes FOR EACH ROW EXECUTE FUNCTION episodes_delete_guard();--> statement-breakpoint
-- 종료 상태(locked·discarded) 행의 상태·버전 포인터 변경 금지(02 5.1, 07 9.3)
CREATE FUNCTION episodes_locked_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('locked', 'discarded')
     AND (NEW.status, NEW.current_version_id, NEW.current_beats_version_id, NEW.locked_version_id)
         IS DISTINCT FROM
         (OLD.status, OLD.current_version_id, OLD.current_beats_version_id, OLD.locked_version_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'terminal_status', DETAIL = 'episodes:' || OLD.status;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER episodes_locked_guard BEFORE UPDATE ON episodes FOR EACH ROW EXECUTE FUNCTION episodes_locked_guard();
