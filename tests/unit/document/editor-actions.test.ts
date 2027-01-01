// 문서 에디터 행위 가능 여부(08 3.3 D-02 `allowedActions`·`disabledReasons`, 11 7.2, 03 FR-152).
// 11 7.2 "문서 승인" 행을 명세에서 읽어 픽스처로 쓰고, 이유 문구·`code`가 표와 1:1인지 본다(11 7.2 "클라이언트 테스트는 이 표를 픽스처로").
import { describe, expect, it } from 'vitest';

import {
  APPROVE_DISABLED_MESSAGES,
  computeDocumentActions,
  type DocumentActionsInput,
} from '@/server/domain/document/editor-actions';

import { parseMarkdownTable, readSpecSection } from '../../helpers/spec-table';
import { makeContext, makeDocuments, makeSnapshot } from './builders';

const CHARACTERS_BASIS = { project_brief: 'v_project_brief', worldbuilding: 'v_worldbuilding' };
const passReport = { id: 'cr_1', verdict: 'pass' as const };

// 승인 가능한 ③ in_review 기본 입력. 각 케이스가 조건 하나만 깬다.
const input = (
  overrides: {
    doc?: Parameters<typeof makeSnapshot>[0];
    ctx?: Parameters<typeof makeContext>[0];
    archived?: boolean;
    activeJob?: DocumentActionsInput['activeJob'];
  } = {},
): DocumentActionsInput => ({
  doc: makeSnapshot({ status: 'in_review', basis: CHARACTERS_BASIS, ...overrides.doc }),
  ctx: makeContext({ latestReport: passReport, ...overrides.ctx }),
  archived: overrides.archived ?? false,
  activeJob: overrides.activeJob ?? null,
});

// 11 7.2 표 "문서 승인" 행의 `"문구" → \`CODE\`` 쌍(표기 순)
const approveRow = (): { message: string; code: string }[] => {
  const rows = parseMarkdownTable(readSpecSection('spec/design/11-ui-screens.md', '### 7.2'));
  const row = rows.find((cells) => cells[0]?.startsWith('문서 "승인"'));
  if (row === undefined) throw new Error('11 7.2 문서 승인 행이 없음');
  return [...(row[3] ?? '').matchAll(/"([^"]+)"\s*→\s*`([A-Z_]+)`/g)].map((match) => ({
    message: match[1] ?? '',
    code: match[2] ?? '',
  }));
};

// 표 코드마다 그 조건 하나만 깨는 입력
const BREAK_ONE: Record<string, DocumentActionsInput> = {
  JOB_ALREADY_RUNNING: input({ ctx: { hasActiveJob: true } }),
  EPISODE_JOB_RUNNING: input({ ctx: { hasRunningEpisodeJob: true } }),
  COPYRIGHT_BLOCKED: input({
    doc: { status: 'blocked' },
    ctx: { latestReport: { id: 'cr_1', verdict: 'block' } },
  }),
  DOCUMENT_DEPENDENCY_NOT_APPROVED: input({
    ctx: { documents: makeDocuments({ worldbuilding: 'draft' }) },
  }),
  DOCUMENT_BASIS_OUTDATED: input({
    doc: { basis: { project_brief: 'v_project_brief', worldbuilding: 'v_worldbuilding_old' } },
  }),
};

describe('11 7.2 문서 승인 버튼 규칙 표 픽스처(02 6.3)', () => {
  const fixture = approveRow();

  it('FR-152 11 7.2 문서 승인 행은 이유 5개이고 코드가 APPROVE_DISABLED_MESSAGES와 같다', () => {
    expect(fixture.map((entry) => entry.code)).toEqual(Object.keys(APPROVE_DISABLED_MESSAGES));
    expect(fixture.map((entry) => entry.code)).toEqual(Object.keys(BREAK_ONE));
  });

  it('FR-152 활성 조건을 모두 만족하면 승인이 allowedActions에 있다', () => {
    const actions = computeDocumentActions(input());
    expect(actions.allowedActions).toContain('approve');
    expect(actions.disabledReasons.approve).toBeUndefined();
  });

  it.each(approveRow())(
    '$code 조건 하나만 깨지면 승인 비활성 + 표의 문구 "$message"',
    ({ code, message }) => {
      const scenario = BREAK_ONE[code];
      if (scenario === undefined) throw new Error(`픽스처 없음: ${code}`);
      const actions = computeDocumentActions(scenario);
      expect(actions.allowedActions).not.toContain('approve');
      expect(actions.disabledReasons.approve).toEqual({ code, message });
    },
  );

  it('JOB_ALREADY_RUNNING 여러 조건이 겹치면 가드 평가 순서(02 1.3)의 첫 이유 1개만 준다', () => {
    const actions = computeDocumentActions(
      input({
        doc: { status: 'blocked' },
        ctx: { hasActiveJob: true, hasRunningEpisodeJob: true },
      }),
    );
    expect(actions.disabledReasons.approve?.code).toBe('JOB_ALREADY_RUNNING');
  });
});

describe('FR-152 상태별 행위 가능 여부(11 5.4 권한)', () => {
  it('AC-152-1 blocked 문서는 승인 비활성, 이유 "저작권 차단 — 수정 후 재검사가 필요합니다"', () => {
    const actions = computeDocumentActions(BREAK_ONE.COPYRIGHT_BLOCKED!);
    expect(actions.disabledReasons.approve?.message).toBe(
      '저작권 차단 — 수정 후 재검사가 필요합니다',
    );
    expect(actions.allowedActions).toEqual(expect.arrayContaining(['edit', 'generate', 'revise']));
  });

  it('AC-152-2 copyright_check 문서는 취소만 가능하고 편집(edit)은 막힌다', () => {
    const actions = computeDocumentActions(
      input({
        doc: { status: 'copyright_check' },
        ctx: { hasActiveJob: true, latestReport: null },
        activeJob: { id: 'job_1', cancelRequested: false },
      }),
    );
    expect(actions.allowedActions).toEqual(['cancel_job']);
    expect(actions.disabledReasons.edit?.code).toBe('JOB_ALREADY_RUNNING');
  });

  it('JOB_NOT_CANCELABLE 취소를 이미 요청한 작업은 다시 취소할 수 없다', () => {
    const actions = computeDocumentActions(
      input({ ctx: { hasActiveJob: true }, activeJob: { id: 'job_1', cancelRequested: true } }),
    );
    expect(actions.disabledReasons.cancel_job).toEqual({
      code: 'JOB_NOT_CANCELABLE',
      message: '취소를 요청했습니다',
    });
  });

  it('DOCUMENT_DEPENDENCY_NOT_APPROVED 의존 미승인이면 생성·검토 요청은 FR-120 문구, 직접 편집은 가능', () => {
    const actions = computeDocumentActions(
      input({
        doc: { status: 'draft', basis: null },
        ctx: { documents: makeDocuments({ project_brief: 'draft', worldbuilding: 'draft' }) },
      }),
    );
    expect(actions.disabledReasons.generate?.message).toBe('①② 승인 후 생성할 수 있습니다');
    expect(actions.disabledReasons.submit?.message).toBe('①② 승인 후 검토 요청할 수 있습니다');
    expect(actions.allowedActions).toContain('edit');
  });

  it('PROJECT_ARCHIVED 보관 프로젝트는 모든 행위가 PROJECT_ARCHIVED로 막힌다(08 1.4 순서)', () => {
    const actions = computeDocumentActions(
      input({
        archived: true,
        ctx: { hasActiveJob: true },
        activeJob: { id: 'j', cancelRequested: false },
      }),
    );
    expect(actions.allowedActions).toEqual([]);
    expect(Object.values(actions.disabledReasons).every((r) => r.code === 'PROJECT_ARCHIVED')).toBe(
      true,
    );
  });
});
