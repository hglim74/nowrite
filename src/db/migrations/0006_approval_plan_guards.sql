-- T-105 custom 마이그레이션 B(07 9.2·9.4, D-94·D-95). 0005는 이미 적용됐으므로 다음 번호 파일로 붙인다(D-689).
-- 제한 갱신(D-94): 삭제, 불변 컬럼 변경, 1회 컬럼 재기록, 종료 상태 이탈을 막는다.
CREATE FUNCTION plan_revisions_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'delete_forbidden', DETAIL = 'plan_revisions';
  END IF;
  -- 불변 컬럼
  IF (NEW.id, NEW.owner_id, NEW.project_id, NEW.kind, NEW.old_total, NEW.new_total, NEW.instruction,
      NEW.locked_count_at_request, NEW.story_state_as_of, NEW.basis_arc_version_id, NEW.basis_outline_version_id,
      NEW.reverts_revision_id, NEW.job_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.owner_id, OLD.project_id, OLD.kind, OLD.old_total, OLD.new_total, OLD.instruction,
      OLD.locked_count_at_request, OLD.story_state_as_of, OLD.basis_arc_version_id, OLD.basis_outline_version_id,
      OLD.reverts_revision_id, OLD.job_id, OLD.created_at) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'immutable_column', DETAIL = 'plan_revisions';
  END IF;
  -- 1회만 쓰는 컬럼: 이미 값이 있으면 변경 불가
  IF (OLD.diff IS NOT NULL AND NEW.diff IS DISTINCT FROM OLD.diff)
     OR (OLD.selected_option_id IS NOT NULL AND NEW.selected_option_id IS DISTINCT FROM OLD.selected_option_id)
     OR (OLD.locked_count_at_approval IS NOT NULL AND NEW.locked_count_at_approval IS DISTINCT FROM OLD.locked_count_at_approval)
     OR (OLD.result_arc_version_id IS NOT NULL AND NEW.result_arc_version_id IS DISTINCT FROM OLD.result_arc_version_id)
     OR (OLD.result_outline_version_id IS NOT NULL AND NEW.result_outline_version_id IS DISTINCT FROM OLD.result_outline_version_id)
     OR (OLD.model IS NOT NULL AND NEW.model IS DISTINCT FROM OLD.model)
     OR (OLD.input_filter_result IS NOT NULL AND NEW.input_filter_result IS DISTINCT FROM OLD.input_filter_result)
     OR (OLD.failure IS NOT NULL AND NEW.failure IS DISTINCT FROM OLD.failure)
     OR (OLD.approved_at IS NOT NULL AND NEW.approved_at IS DISTINCT FROM OLD.approved_at)
     OR (OLD.rejected_at IS NOT NULL AND NEW.rejected_at IS DISTINCT FROM OLD.rejected_at)
     OR (OLD.failed_at IS NOT NULL AND NEW.failed_at IS DISTINCT FROM OLD.failed_at) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'write_once_column', DETAIL = 'plan_revisions';
  END IF;
  -- 종료 상태에서 나가는 전이 금지(02 7.1)
  IF OLD.status IN ('approved','rejected','failed') AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'terminal_status', DETAIL = 'plan_revisions';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER plan_revisions_guard BEFORE UPDATE OR DELETE ON plan_revisions
  FOR EACH ROW EXECUTE FUNCTION plan_revisions_guard();--> statement-breakpoint
-- 승인 게이트(D-95, KPI-5 = 0건의 DB 보장). 앱 가드(G-REPORT·G-REASON)를 INSERT 시점에 다시 검사한다.
CREATE FUNCTION approvals_gate_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r copyright_reports%ROWTYPE; latest uuid;
BEGIN
  IF NEW.decision = 'approve' AND NEW.target_type IN ('document','episode') THEN
    SELECT * INTO r FROM copyright_reports WHERE id = NEW.copyright_report_id;
    -- 보고서가 승인 대상 버전을 검사한 것이어야 한다
    IF (NEW.target_type = 'document' AND r.document_version_id IS DISTINCT FROM NEW.document_version_id)
       OR (NEW.target_type = 'episode' AND r.episode_version_id IS DISTINCT FROM NEW.episode_version_id) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'approval_report_version_mismatch';
    END IF;
    -- 그 버전의 최신 보고서여야 한다(G-REPORT)
    SELECT id INTO latest FROM copyright_reports
      WHERE (NEW.target_type = 'document' AND document_version_id = NEW.document_version_id)
         OR (NEW.target_type = 'episode' AND episode_version_id = NEW.episode_version_id)
      ORDER BY created_at DESC, id DESC LIMIT 1;
    IF latest IS DISTINCT FROM r.id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'approval_report_not_latest';
    END IF;
    IF r.verdict = 'block' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'approval_blocked_report';
    END IF;
    IF r.verdict = 'warn' AND (NEW.reason IS NULL OR char_length(btrim(NEW.reason)) < 10) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'approval_warn_reason_required';
    END IF;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER approvals_gate_check BEFORE INSERT ON approvals FOR EACH ROW EXECUTE FUNCTION approvals_gate_check();
