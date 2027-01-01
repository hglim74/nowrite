import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  DOCUMENT_STATUSES,
  DOCUMENT_TYPES,
  type DocumentStatus,
  type DocumentType,
} from '@/db/schema/enums';
import { DOCUMENT_TOPOLOGICAL_ORDER } from '@/server/domain/document/dependencies';
import {
  ALLOWED_STATUSES,
  type DocumentEvent,
  type DocumentEventType,
  initialDocumentStates,
  MAX_DOCUMENT_CHARS,
  MAX_REASON_CHARS,
  MIN_WARN_REASON_CHARS,
  transitionDocument,
  USER_EVENT_TYPES,
} from '@/server/domain/document/state-machine';
import type { ErrorCode } from '@/server/errors';

import { parseMarkdownTable, readSpecSection } from '../../helpers/spec-table';
import { makeContext, makeDocuments, makeSnapshot, SAMPLE_EVENTS } from './builders';

const EVENT_TYPES = Object.keys(SAMPLE_EVENTS) as DocumentEventType[];

describe('TD-00 초기 상태(02 2.1, D-614)', () => {
  it('TD-00 프로젝트 생성 시 6종 draft·버전 null', () => {
    const states = initialDocumentStates();
    expect(states.map((s) => s.type)).toEqual(DOCUMENT_TOPOLOGICAL_ORDER);
    expect(new Set(states.map((s) => s.type))).toEqual(new Set(DOCUMENT_TYPES));
    for (const state of states) {
      expect(state).toEqual({
        type: state.type,
        status: 'draft',
        currentVersionId: null,
        approvedVersionId: null,
        approvedContentHash: null,
        basis: null,
        checkEntry: null,
        staleReason: null,
        staleSourceDocumentType: null,
        staleSourcePlanRevisionId: null,
      });
    }
  });
});

describe('허용 표(02 2.3 현재 상태 열)', () => {
  it('ALLOWED_STATUSES는 모든 이벤트 type을 정의한다', () => {
    expect(new Set(Object.keys(ALLOWED_STATUSES))).toEqual(new Set(EVENT_TYPES));
  });

  const undefinedCombos: [DocumentStatus, DocumentEventType][] = DOCUMENT_STATUSES.flatMap(
    (status) =>
      EVENT_TYPES.filter((eventType) => !ALLOWED_STATUSES[eventType].includes(status)).map(
        (eventType) => [status, eventType] as [DocumentStatus, DocumentEventType],
      ),
  );

  it.each(undefinedCombos.filter(([s, e]) => !(s === 'blocked' && e === 'approve')))(
    'DOCUMENT_INVALID_TRANSITION 정의되지 않은 조합 %s + %s는 거절한다',
    (status, eventType) => {
      const result = transitionDocument(
        makeSnapshot({ status }),
        SAMPLE_EVENTS[eventType],
        makeContext(),
      );
      expect(result).toEqual({
        ok: false,
        error: { code: 'DOCUMENT_INVALID_TRANSITION', details: { status, event: eventType } },
      });
    },
  );

  it('COPYRIGHT_BLOCKED blocked 상태에서 approve는 COPYRIGHT_BLOCKED(02 1.3-3)', () => {
    expect(undefinedCombos).toContainEqual(['blocked', 'approve']);
    const result = transitionDocument(
      makeSnapshot({ status: 'blocked' }),
      SAMPLE_EVENTS.approve,
      makeContext(),
    );
    expect(result).toEqual({ ok: false, error: { code: 'COPYRIGHT_BLOCKED' } });
  });
});

// 02 2.3 전이 표를 읽어 행 ID·현재 상태 열을 코드·테스트와 대조한다(D-369, D-620).
// 명세 표가 바뀌면 이 블록이 실패하므로 코드와 테스트를 함께 고쳐야 한다.
describe('명세 대조(02 2.3 전이 표, D-620)', () => {
  const rows = parseMarkdownTable(readSpecSection('spec/02-state-machines.md', '### 2.3'));
  const rowById = new Map(rows.map((row) => [row[0]!, row]));
  const statusCodes = (cell: string): DocumentStatus[] =>
    [...cell.matchAll(/`([a-z_]+)`/g)]
      .map((m) => m[1]!)
      .filter((code): code is DocumentStatus =>
        (DOCUMENT_STATUSES as readonly string[]).includes(code),
      );

  // "TD-01 요청 시점과 같은 상태"는 참조한 행의 상태로 풀고, 부수효과의 "이미 `stale`"은 stale 입력을 허용한다.
  // `(①만)`·`(④·⑤만)` 주석은 상태 코드가 아니므로 백틱 코드만 뽑으면 빠진다.
  const rowStatuses = (row: readonly string[]): DocumentStatus[] => {
    const cell = row[1]!;
    const ref = /^(TD-\d{2}) 요청 시점과 같은 상태$/.exec(cell)?.[1];
    const base = ref ? statusCodes(rowById.get(ref)![1]!) : statusCodes(cell);
    return row[5]!.includes('이미 `stale`') && !base.includes('stale') ? [...base, 'stale'] : base;
  };

  const rowEvents = (row: readonly string[]): DocumentEventType[] =>
    [...row[2]!.matchAll(/`([a-z_]+)`/g)]
      .map((m) => m[1]!)
      .filter((code): code is DocumentEventType => (EVENT_TYPES as string[]).includes(code));

  const expectedIds = Array.from({ length: 16 }, (_, i) => `TD-${String(i).padStart(2, '0')}`);

  it('D-620 전이 표 행 ID 집합은 TD-00~TD-15다', () => {
    expect(rows.map((row) => row[0])).toEqual(expectedIds);
  });

  it('D-620 전이 표의 모든 행 ID에 테스트 이름이 1개 이상 있다', () => {
    const source = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    const tested = new Set(
      [...source.matchAll(/'((?:TD-\d{2} )+)/g)].flatMap((m) => m[1]!.trim().split(' ')),
    );
    expect([...tested].sort()).toEqual(expectedIds);
  });

  it('D-620 행 TD-00만 이벤트가 상태 머신 밖이다(initialDocumentStates)', () => {
    expect(rows.filter((row) => rowEvents(row).length === 0).map((row) => row[0])).toEqual([
      expectedIds[0],
    ]);
    expect(statusCodes(rows[0]![4]!)).toEqual(['draft']);
  });

  it('D-620 이벤트별 현재 상태 집합이 ALLOWED_STATUSES와 같다', () => {
    const fromSpec = new Map<DocumentEventType, Set<DocumentStatus>>();
    for (const row of rows) {
      for (const eventType of rowEvents(row)) {
        const set = fromSpec.get(eventType) ?? new Set<DocumentStatus>();
        for (const status of rowStatuses(row)) set.add(status);
        fromSpec.set(eventType, set);
      }
    }
    expect(new Set(fromSpec.keys())).toEqual(new Set(EVENT_TYPES));
    for (const eventType of EVENT_TYPES) {
      expect([...fromSpec.get(eventType)!].sort(), eventType).toEqual(
        [...ALLOWED_STATUSES[eventType]].sort(),
      );
    }
  });
});

describe('가드 평가 순서(02 1.3)', () => {
  it.each(['human_edit_saved', 'reverted', 'generate_requested', 'submit'] as const)(
    'JOB_ALREADY_RUNNING copyright_check에서 %s는 검사 작업이 활성이므로 거절한다',
    (eventType) => {
      const result = transitionDocument(
        makeSnapshot({ status: 'copyright_check', checkEntry: 'draft' }),
        SAMPLE_EVENTS[eventType],
        makeContext({ hasActiveJob: true }),
      );
      expect(result).toEqual({ ok: false, error: { code: 'JOB_ALREADY_RUNNING' } });
    },
  );

  it('JOB_ALREADY_RUNNING 활성 작업 + 잘못된 상태면 JOB_ALREADY_RUNNING이 우선한다', () => {
    const result = transitionDocument(
      makeSnapshot({ status: 'approved' }),
      SAMPLE_EVENTS.submit,
      makeContext({ hasActiveJob: true }),
    );
    expect(result).toEqual({ ok: false, error: { code: 'JOB_ALREADY_RUNNING' } });
  });

  it('JOB_ALREADY_RUNNING blocked + approve라도 활성 작업이 있으면 JOB_ALREADY_RUNNING이 우선한다', () => {
    const result = transitionDocument(
      makeSnapshot({ status: 'blocked' }),
      SAMPLE_EVENTS.approve,
      makeContext({ hasActiveJob: true }),
    );
    expect(result).toEqual({ ok: false, error: { code: 'JOB_ALREADY_RUNNING' } });
  });

  it('JOB_ALREADY_RUNNING 활성 작업과 회차 작업이 함께면 G-NOJOB이 G-NO-EPISODE-JOB보다 먼저다', () => {
    const result = transitionDocument(
      makeSnapshot({ status: 'in_review' }),
      SAMPLE_EVENTS.approve,
      makeContext({ hasActiveJob: true, hasRunningEpisodeJob: true }),
    );
    expect(result).toEqual({ ok: false, error: { code: 'JOB_ALREADY_RUNNING' } });
  });

  // G-NO-EPISODE-JOB은 1.3-2 단계라 상태 허용(1.3-3)보다 먼저 본다(D-623).
  it.each(['blocked', 'draft', 'approved'] as const)(
    'TD-11 EPISODE_JOB_RUNNING 회차 작업 실행 중 %s + approve는 상태 판정보다 먼저 거절한다(02 1.3-2, D-623)',
    (status) => {
      const result = transitionDocument(
        makeSnapshot({ status }),
        SAMPLE_EVENTS.approve,
        makeContext({ hasRunningEpisodeJob: true }),
      );
      expect(result).toEqual({ ok: false, error: { code: 'EPISODE_JOB_RUNNING' } });
    },
  );

  it.each(EVENT_TYPES.filter((eventType) => eventType !== 'approve'))(
    'G-NO-EPISODE-JOB은 approve 외 이벤트 %s에는 적용하지 않는다(02 2.3, D-623)',
    (eventType) => {
      const status = ALLOWED_STATUSES[eventType][0]!;
      const result = transitionDocument(
        makeSnapshot({ status, checkEntry: 'draft', staleReason: 'upstream_changed' }),
        SAMPLE_EVENTS[eventType],
        makeContext({ hasRunningEpisodeJob: true }),
      );
      expect(!result.ok && result.error.code).not.toBe('EPISODE_JOB_RUNNING');
    },
  );

  it.each(EVENT_TYPES.filter((eventType) => !USER_EVENT_TYPES.has(eventType)))(
    'DOCUMENT_INVALID_TRANSITION 워커·시스템 이벤트 %s는 활성 작업이 있어도 G-NOJOB을 보지 않는다',
    (eventType) => {
      const status = DOCUMENT_STATUSES.find((s) => !ALLOWED_STATUSES[eventType].includes(s));
      expect(status).toBeDefined();
      const result = transitionDocument(
        makeSnapshot({ status: status! }),
        SAMPLE_EVENTS[eventType],
        makeContext({ hasActiveJob: true }),
      );
      expect(result.ok).toBe(false);
      expect(!result.ok && result.error.code).toBe('DOCUMENT_INVALID_TRANSITION');
    },
  );
});

const EDITABLE_STATUSES = ALLOWED_STATUSES.generate_requested;
// makeSnapshot 기본 type(③ characters)의 직접 의존 ①②가 makeDocuments 기본값으로 승인된 basis.
const CHARACTERS_BASIS = { project_brief: 'v_project_brief', worldbuilding: 'v_worldbuilding' };

const errorOf = (result: ReturnType<typeof transitionDocument>) =>
  result.ok ? null : result.error;

describe('TD-01 generate_requested(02 2.3, FR-120)', () => {
  it.each(EDITABLE_STATUSES)(
    'TD-01 %s에서 생성 요청은 상태를 유지하고 근거를 payload에 고정한다',
    (status) => {
      const result = transitionDocument(
        makeSnapshot({ status }),
        { type: 'generate_requested', mode: 'generate' },
        makeContext(),
      );
      expect(result).toEqual({
        ok: true,
        value: {
          next: status,
          effects: [{ type: 'enqueue_generation_job', mode: 'generate', basis: CHARACTERS_BASIS }],
        },
      });
    },
  );

  it('TD-01 ①은 프로젝트 설정 리비전을 근거로 고정한다', () => {
    const result = transitionDocument(
      makeSnapshot({ type: 'project_brief', currentVersionId: null }),
      { type: 'generate_requested', mode: 'generate' },
      makeContext({ projectSettingsRev: 3, documents: makeDocuments({ worldbuilding: 'draft' }) }),
    );
    expect(result.ok && result.value.effects).toEqual([
      { type: 'enqueue_generation_job', mode: 'generate', basis: { project_settings_rev: 3 } },
    ]);
  });

  it('TD-01 AC-120-1 DOCUMENT_DEPENDENCY_NOT_APPROVED ② in_review면 ③ 생성 요청은 미승인 목록과 함께 거절한다', () => {
    const result = transitionDocument(
      makeSnapshot({ type: 'characters' }),
      { type: 'generate_requested', mode: 'generate' },
      makeContext({ documents: makeDocuments({ worldbuilding: 'in_review' }) }),
    );
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'DOCUMENT_DEPENDENCY_NOT_APPROVED',
        details: { documents: ['worldbuilding'] },
      },
    });
  });

  it('TD-01 AC-120-2 ④ draft여도 ⑥ 생성 요청은 성공한다', () => {
    const result = transitionDocument(
      makeSnapshot({ type: 'style_guide' }),
      { type: 'generate_requested', mode: 'generate' },
      makeContext({ documents: makeDocuments({ arc_structure: 'draft' }) }),
    );
    expect(result.ok && result.value.effects).toEqual([
      {
        type: 'enqueue_generation_job',
        mode: 'generate',
        basis: { project_brief: 'v_project_brief', characters: 'v_characters' },
      },
    ]);
  });

  it('TD-01 CONTENT_EMPTY 현재 버전이 없으면 AI 수정 요청은 거절한다', () => {
    const result = transitionDocument(
      makeSnapshot({ currentVersionId: null }),
      { type: 'generate_requested', mode: 'revise' },
      makeContext(),
    );
    expect(result).toEqual({ ok: false, error: { code: 'CONTENT_EMPTY' } });
  });

  it('TD-01 현재 버전이 없어도 새 생성은 성공하고, 버전이 있으면 AI 수정 요청도 성공한다', () => {
    const generate = transitionDocument(
      makeSnapshot({ currentVersionId: null }),
      { type: 'generate_requested', mode: 'generate' },
      makeContext(),
    );
    const revise = transitionDocument(
      makeSnapshot(),
      { type: 'generate_requested', mode: 'revise' },
      makeContext(),
    );
    expect(generate.ok).toBe(true);
    expect(revise.ok && revise.value.effects).toEqual([
      { type: 'enqueue_generation_job', mode: 'revise', basis: CHARACTERS_BASIS },
    ]);
  });

  it('TD-01 DOCUMENT_DEPENDENCY_NOT_APPROVED G-DEPS가 CONTENT_EMPTY보다 먼저다', () => {
    const result = transitionDocument(
      makeSnapshot({ currentVersionId: null }),
      { type: 'generate_requested', mode: 'revise' },
      makeContext({ documents: makeDocuments({ project_brief: 'draft' }) }),
    );
    expect(errorOf(result)?.code).toBe('DOCUMENT_DEPENDENCY_NOT_APPROVED');
  });

  it('TD-01 JOB_ALREADY_RUNNING 활성 작업이 있으면 거절한다', () => {
    const result = transitionDocument(
      makeSnapshot(),
      SAMPLE_EVENTS.generate_requested,
      makeContext({ hasActiveJob: true }),
    );
    expect(result).toEqual({ ok: false, error: { code: 'JOB_ALREADY_RUNNING' } });
  });
});

describe('TD-05 human_edit_saved·reverted(02 2.3·2.4)', () => {
  it.each(EDITABLE_STATUSES)('TD-05 %s에서 사람 편집 저장은 draft로 간다', (status) => {
    const result = transitionDocument(
      makeSnapshot({ status, approvedVersionId: 'v_old', basis: CHARACTERS_BASIS }),
      { type: 'human_edit_saved', charCount: 100 },
      makeContext(),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        next: 'draft',
        effects: [{ type: 'save_version', createdBy: 'human', source: 'human_edit' }],
      },
    });
  });

  it.each(EDITABLE_STATUSES)(
    'TD-05 %s에서 되돌리기는 원본 created_by를 복사해 draft로 간다',
    (status) => {
      const result = transitionDocument(
        makeSnapshot({ status }),
        { type: 'reverted', charCount: 100 },
        makeContext(),
      );
      expect(result).toEqual({
        ok: true,
        value: {
          next: 'draft',
          effects: [{ type: 'save_version', createdBy: 'copy_original', source: 'revert' }],
        },
      });
    },
  );

  it('TD-05 승인 버전·basis를 바꾸는 효과가 없다(02 2.4)', () => {
    const result = transitionDocument(
      makeSnapshot({ status: 'approved', approvedVersionId: 'v_current', basis: CHARACTERS_BASIS }),
      SAMPLE_EVENTS.human_edit_saved,
      makeContext(),
    );
    const types = result.ok ? result.value.effects.map((e) => e.type) : [];
    expect(types).not.toContain('set_basis');
    expect(types).not.toContain('set_approved_version');
  });

  it.each(['human_edit_saved', 'reverted'] as const)(
    'TD-05 VALIDATION_ERROR %s 본문 200,000자는 통과하고 200,001자는 거절한다',
    (type) => {
      const atMax = transitionDocument(
        makeSnapshot(),
        { type, charCount: MAX_DOCUMENT_CHARS },
        makeContext(),
      );
      const over = transitionDocument(
        makeSnapshot(),
        { type, charCount: MAX_DOCUMENT_CHARS + 1 },
        makeContext(),
      );
      expect(MAX_DOCUMENT_CHARS).toBe(200_000);
      expect(atMax.ok).toBe(true);
      expect(errorOf(over)).toEqual({
        code: 'VALIDATION_ERROR',
        details: {
          fields: [{ field: 'content', code: 'too_big', message: '200000자를 넘을 수 없습니다.' }],
        },
      });
    },
  );

  it('TD-05 AC-120-3 ① draft여도 ② 직접 편집 저장은 성공한다', () => {
    const result = transitionDocument(
      makeSnapshot({ type: 'worldbuilding' }),
      SAMPLE_EVENTS.human_edit_saved,
      makeContext({ documents: makeDocuments({ project_brief: 'draft' }) }),
    );
    expect(result.ok && result.value.next).toBe('draft');
  });

  it('TD-05 JOB_ALREADY_RUNNING 활성 작업이 길이 초과보다 먼저다', () => {
    const result = transitionDocument(
      makeSnapshot(),
      { type: 'human_edit_saved', charCount: MAX_DOCUMENT_CHARS + 1 },
      makeContext({ hasActiveJob: true }),
    );
    expect(errorOf(result)?.code).toBe('JOB_ALREADY_RUNNING');
  });
});

describe('TD-06 submit(02 2.3, D-36)', () => {
  it('TD-06 draft 제출은 basis를 현재 승인 버전으로 갱신하고 검사를 등록한다', () => {
    const result = transitionDocument(
      makeSnapshot({ basis: { project_brief: 'v_stale', worldbuilding: 'v_stale' } }),
      SAMPLE_EVENTS.submit,
      makeContext(),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        next: 'copyright_check',
        effects: [
          { type: 'set_basis', basis: CHARACTERS_BASIS },
          { type: 'set_check_entry', value: 'draft' },
          { type: 'enqueue_copyright_check' },
        ],
      },
    });
  });

  it('TD-06 CONTENT_EMPTY 현재 버전이 없으면 거절한다', () => {
    const result = transitionDocument(
      makeSnapshot({ currentVersionId: null }),
      SAMPLE_EVENTS.submit,
      makeContext({ currentVersion: null }),
    );
    expect(result).toEqual({ ok: false, error: { code: 'CONTENT_EMPTY' } });
  });

  it('TD-06 CONTENT_EMPTY 0자면 거절하고 1자는 통과한다', () => {
    const empty = transitionDocument(
      makeSnapshot(),
      SAMPLE_EVENTS.submit,
      makeContext({ currentVersion: { id: 'v_current', charCount: 0, contentHash: 'h0' } }),
    );
    const one = transitionDocument(
      makeSnapshot(),
      SAMPLE_EVENTS.submit,
      makeContext({ currentVersion: { id: 'v_current', charCount: 1, contentHash: 'h1' } }),
    );
    expect(errorOf(empty)?.code).toBe('CONTENT_EMPTY');
    expect(one.ok).toBe(true);
  });

  it('TD-06 AC-120-3 DOCUMENT_DEPENDENCY_NOT_APPROVED ① draft면 ② 제출은 거절한다', () => {
    const result = transitionDocument(
      makeSnapshot({ type: 'worldbuilding' }),
      SAMPLE_EVENTS.submit,
      makeContext({ documents: makeDocuments({ project_brief: 'draft' }) }),
    );
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'DOCUMENT_DEPENDENCY_NOT_APPROVED',
        details: { documents: ['project_brief'] },
      },
    });
  });

  it('TD-06 D-36 BLOCKED_CONTENT_UNCHANGED 과거 block 해시와 같은 내용은 제출할 수 없다', () => {
    const result = transitionDocument(
      makeSnapshot(),
      SAMPLE_EVENTS.submit,
      makeContext({ blockedContentHashes: ['hash_other', 'hash_current'] }),
    );
    expect(result).toEqual({ ok: false, error: { code: 'BLOCKED_CONTENT_UNCHANGED' } });
  });

  it('TD-06 가드가 동시에 실패하면 표 순서(G-NONEMPTY → G-DEPS → G-NOT-BLOCKED-HASH)의 첫 코드를 돌려준다', () => {
    const allFail = makeContext({
      currentVersion: { id: 'v_current', charCount: 0, contentHash: 'hash_current' },
      documents: makeDocuments({ project_brief: 'draft' }),
      blockedContentHashes: ['hash_current'],
    });
    expect(errorOf(transitionDocument(makeSnapshot(), SAMPLE_EVENTS.submit, allFail))?.code).toBe(
      'CONTENT_EMPTY',
    );
    const depsAndHash = makeContext({
      documents: makeDocuments({ project_brief: 'draft' }),
      blockedContentHashes: ['hash_current'],
    });
    expect(
      errorOf(transitionDocument(makeSnapshot(), SAMPLE_EVENTS.submit, depsAndHash))?.code,
    ).toBe('DOCUMENT_DEPENDENCY_NOT_APPROVED');
  });
});

describe('TD-07 reconfirm(02 2.3, FR-142, D-35)', () => {
  const staleSnapshot = (overrides: Parameters<typeof makeSnapshot>[0] = {}) =>
    makeSnapshot({
      status: 'stale',
      approvedVersionId: 'v_current',
      basis: { project_brief: 'v_old', worldbuilding: 'v_old' },
      staleReason: 'upstream_changed',
      staleSourceDocumentType: 'worldbuilding',
      ...overrides,
    });

  it('TD-07 AC-142-1 ③ stale(upstream_changed) 재확인은 check_entry = stale로 검사에 들어간다', () => {
    const result = transitionDocument(staleSnapshot(), SAMPLE_EVENTS.reconfirm, makeContext());
    expect(result).toEqual({
      ok: true,
      value: {
        next: 'copyright_check',
        effects: [
          { type: 'set_basis', basis: CHARACTERS_BASIS },
          { type: 'set_check_entry', value: 'stale' },
          { type: 'enqueue_copyright_check' },
        ],
      },
    });
  });

  it('TD-07 project_settings_changed 사유도 재확인할 수 있다', () => {
    const result = transitionDocument(
      staleSnapshot({
        type: 'project_brief',
        staleReason: 'project_settings_changed',
        staleSourceDocumentType: null,
      }),
      SAMPLE_EVENTS.reconfirm,
      makeContext({ projectSettingsRev: 4 }),
    );
    expect(result.ok && result.value.effects[0]).toEqual({
      type: 'set_basis',
      basis: { project_settings_rev: 4 },
    });
  });

  it('TD-07 AC-142-2 DOCUMENT_DEPENDENCY_NOT_APPROVED ④ stale이면 ⑤ 재확인은 거절한다', () => {
    const result = transitionDocument(
      staleSnapshot({ type: 'episode_outline', staleSourceDocumentType: 'arc_structure' }),
      SAMPLE_EVENTS.reconfirm,
      makeContext({
        documents: makeDocuments({ arc_structure: 'stale', episode_outline: 'stale' }),
      }),
    );
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'DOCUMENT_DEPENDENCY_NOT_APPROVED',
        details: { documents: ['arc_structure'] },
      },
    });
  });

  it('TD-07 AC-142-3 RECONFIRM_NOT_ALLOWED ④ stale(plan_revision) 재확인은 거절한다', () => {
    const result = transitionDocument(
      staleSnapshot({
        type: 'arc_structure',
        staleReason: 'plan_revision',
        staleSourceDocumentType: null,
        staleSourcePlanRevisionId: 'pr_1',
      }),
      SAMPLE_EVENTS.reconfirm,
      makeContext(),
    );
    expect(result).toEqual({ ok: false, error: { code: 'RECONFIRM_NOT_ALLOWED' } });
  });

  it('TD-07 RECONFIRM_NOT_ALLOWED가 G-DEPS보다 먼저다', () => {
    const result = transitionDocument(
      staleSnapshot({ type: 'episode_outline', staleReason: 'plan_revision' }),
      SAMPLE_EVENTS.reconfirm,
      makeContext({ documents: makeDocuments({ arc_structure: 'stale' }) }),
    );
    expect(errorOf(result)?.code).toBe('RECONFIRM_NOT_ALLOWED');
  });

  it('TD-07 RECONFIRM_NOT_ALLOWED stale_reason이 없는 불일치 상태도 재확인을 거절한다', () => {
    const result = transitionDocument(
      staleSnapshot({ staleReason: null }),
      SAMPLE_EVENTS.reconfirm,
      makeContext(),
    );
    expect(errorOf(result)?.code).toBe('RECONFIRM_NOT_ALLOWED');
  });
});

describe('TD-12 request_changes(02 2.3)', () => {
  it('TD-12 in_review 수정 요청은 draft로 가고 Approval을 만든다', () => {
    const result = transitionDocument(
      makeSnapshot({ status: 'in_review' }),
      { type: 'request_changes', reason: '인물 동기를 보강해 주세요.' },
      makeContext(),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        next: 'draft',
        effects: [
          {
            type: 'create_approval',
            decision: 'request_changes',
            reason: '인물 동기를 보강해 주세요.',
          },
        ],
      },
    });
  });

  it('TD-12 reason이 없으면 null로 기록한다', () => {
    const result = transitionDocument(
      makeSnapshot({ status: 'in_review' }),
      SAMPLE_EVENTS.request_changes,
      makeContext(),
    );
    expect(result.ok && result.value.effects).toEqual([
      { type: 'create_approval', decision: 'request_changes', reason: null },
    ]);
  });

  it('TD-12 VALIDATION_ERROR reason 2,000자는 통과하고 2,001자는 거절한다', () => {
    const atMax = transitionDocument(
      makeSnapshot({ status: 'in_review' }),
      { type: 'request_changes', reason: 'a'.repeat(MAX_REASON_CHARS) },
      makeContext(),
    );
    const over = transitionDocument(
      makeSnapshot({ status: 'in_review' }),
      { type: 'request_changes', reason: 'a'.repeat(MAX_REASON_CHARS + 1) },
      makeContext(),
    );
    expect(MAX_REASON_CHARS).toBe(2_000);
    expect(atMax.ok).toBe(true);
    expect(errorOf(over)).toEqual({
      code: 'VALIDATION_ERROR',
      details: {
        fields: [{ field: 'reason', code: 'too_big', message: '2000자를 넘을 수 없습니다.' }],
      },
    });
  });

  it('TD-12 JOB_ALREADY_RUNNING 활성 작업이 있으면 거절한다', () => {
    const result = transitionDocument(
      makeSnapshot({ status: 'in_review' }),
      SAMPLE_EVENTS.request_changes,
      makeContext({ hasActiveJob: true }),
    );
    expect(errorOf(result)?.code).toBe('JOB_ALREADY_RUNNING');
  });
});

describe('TD-02·TD-03 generation_succeeded(02 2.3, FR-121)', () => {
  const succeeded = (
    overrides: Partial<Extract<DocumentEvent, { type: 'generation_succeeded' }>> = {},
  ): DocumentEvent => ({
    type: 'generation_succeeded',
    mode: 'generate',
    basis: CHARACTERS_BASIS,
    basisFresh: true,
    matchesBlockedHash: false,
    ...overrides,
  });

  it.each(EDITABLE_STATUSES)(
    'TD-02 %s에서 생성 결과는 AI 버전을 저장하고 곧장 copyright_check로 간다',
    (status) => {
      const result = transitionDocument(
        makeSnapshot({ status }),
        succeeded(),
        makeContext({ hasActiveJob: true }),
      );
      expect(result).toEqual({
        ok: true,
        value: {
          next: 'copyright_check',
          effects: [
            { type: 'save_version', createdBy: 'ai', source: 'ai_generate' },
            { type: 'set_basis', basis: CHARACTERS_BASIS },
            { type: 'mark_job', status: 'succeeded' },
            { type: 'set_check_entry', value: 'draft' },
            { type: 'enqueue_copyright_check' },
          ],
        },
      });
    },
  );

  it('TD-02 AI 수정 요청 결과는 source = ai_revise로 저장한다', () => {
    const result = transitionDocument(
      makeSnapshot({ status: 'approved' }),
      succeeded({ mode: 'revise' }),
      makeContext(),
    );
    expect(result.ok && result.value.effects[0]).toEqual({
      type: 'save_version',
      createdBy: 'ai',
      source: 'ai_revise',
    });
  });

  it('TD-03 EC-DOC-08 GWT-121-2 AC-121-2 생성 중 근거가 바뀌면 draft로 저장하고 basis_outdated 경고, 검사 없음', () => {
    const outdated = { project_brief: 'v_project_brief', worldbuilding: 'v_old' };
    const result = transitionDocument(
      makeSnapshot({ status: 'approved' }),
      succeeded({ basis: outdated, basisFresh: false }),
      makeContext(),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        next: 'draft',
        effects: [
          { type: 'save_version', createdBy: 'ai', source: 'ai_generate' },
          { type: 'set_basis', basis: outdated },
          { type: 'mark_job', status: 'succeeded' },
          { type: 'job_warning', warning: 'basis_outdated' },
        ],
      },
    });
  });

  it('TD-03 D-36 생성 결과가 과거 block 해시와 같으면 draft로 저장하고 blocked_content_unchanged 경고', () => {
    const result = transitionDocument(
      makeSnapshot({ status: 'blocked' }),
      succeeded({ matchesBlockedHash: true }),
      makeContext(),
    );
    expect(result.ok && result.value.next).toBe('draft');
    expect(result.ok && result.value.effects).toContainEqual({
      type: 'job_warning',
      warning: 'blocked_content_unchanged',
    });
    expect(result.ok && result.value.effects).not.toContainEqual({
      type: 'enqueue_copyright_check',
    });
  });

  it('TD-03 D-613 근거 변경과 차단 해시가 함께면 basis_outdated를 쓴다', () => {
    const result = transitionDocument(
      makeSnapshot({ status: 'stale', staleReason: 'upstream_changed' }),
      succeeded({ basisFresh: false, matchesBlockedHash: true }),
      makeContext(),
    );
    expect(result.ok && result.value.next).toBe('draft');
    expect(
      result.ok && result.value.effects.filter((effect) => effect.type === 'job_warning'),
    ).toEqual([{ type: 'job_warning', warning: 'basis_outdated' }]);
  });

  it('TD-02 DOCUMENT_INVALID_TRANSITION copyright_check에서 생성 결과는 거절한다', () => {
    const result = transitionDocument(
      makeSnapshot({ status: 'copyright_check', checkEntry: 'draft' }),
      succeeded(),
      makeContext({ hasActiveJob: true }),
    );
    expect(errorOf(result)?.code).toBe('DOCUMENT_INVALID_TRANSITION');
  });
});

describe('TD-04 generation_failed(02 2.3·7장)', () => {
  it.each(EDITABLE_STATUSES.flatMap((status) => [false, true].map((c) => [status, c] as const)))(
    'TD-04 %s에서 생성 실패(canceled=%s)는 상태를 바꾸지 않고 작업 상태만 기록한다',
    (status, canceled) => {
      const result = transitionDocument(
        makeSnapshot({ status }),
        { type: 'generation_failed', canceled },
        makeContext({ hasActiveJob: true }),
      );
      expect(result).toEqual({
        ok: true,
        value: {
          next: status,
          effects: [{ type: 'mark_job', status: canceled ? 'canceled' : 'failed' }],
        },
      });
    },
  );
});

describe('TD-08·TD-09 check_completed(02 2.3, D-614)', () => {
  const inCheck = makeSnapshot({ status: 'copyright_check', checkEntry: 'draft' });

  it.each(['pass', 'warn'] as const)(
    'TD-08 판정 %s면 보고서를 저장하고 in_review로 간다',
    (verdict) => {
      const result = transitionDocument(
        inCheck,
        { type: 'check_completed', verdict, reportVersionId: 'v_current' },
        makeContext({ hasActiveJob: true }),
      );
      expect(result).toEqual({
        ok: true,
        value: {
          next: 'in_review',
          effects: [{ type: 'save_copyright_report' }, { type: 'mark_job', status: 'succeeded' }],
        },
      });
    },
  );

  it('TD-09 판정 block이면 보고서를 저장하고 blocked로 가며 차단 해시를 추가한다', () => {
    const result = transitionDocument(
      inCheck,
      { type: 'check_completed', verdict: 'block', reportVersionId: 'v_current' },
      makeContext({ hasActiveJob: true }),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        next: 'blocked',
        effects: [
          { type: 'save_copyright_report' },
          { type: 'mark_job', status: 'succeeded' },
          { type: 'add_blocked_hash' },
        ],
      },
    });
  });

  it.each(['pass', 'warn', 'block'] as const)(
    'TD-08 TD-09 D-614 보고서 대상 버전이 현재 버전과 다르면(%s) 저장만 하고 전이하지 않는다',
    (verdict) => {
      const result = transitionDocument(
        inCheck,
        { type: 'check_completed', verdict, reportVersionId: 'v_old' },
        makeContext({ hasActiveJob: true }),
      );
      expect(result).toEqual({
        ok: true,
        value: {
          next: 'copyright_check',
          effects: [{ type: 'save_copyright_report' }, { type: 'mark_job', status: 'succeeded' }],
        },
      });
    },
  );
});

describe('TD-10 check_failed(02 2.3·2.2 check_entry)', () => {
  it.each([
    ['draft', false],
    ['stale', false],
    ['draft', true],
    ['stale', true],
  ] as const)(
    'TD-10 검사 실패는 check_entry = %s로 돌아간다(canceled=%s)',
    (checkEntry, canceled) => {
      const result = transitionDocument(
        makeSnapshot({ status: 'copyright_check', checkEntry }),
        { type: 'check_failed', canceled },
        makeContext({ hasActiveJob: true }),
      );
      expect(result).toEqual({
        ok: true,
        value: {
          next: checkEntry,
          effects: [{ type: 'mark_job', status: canceled ? 'canceled' : 'failed' }],
        },
      });
    },
  );

  it('TD-10 D-613 check_entry가 없는 copyright_check는 불변식 위반으로 던진다', () => {
    expect(() =>
      transitionDocument(
        makeSnapshot({ status: 'copyright_check', checkEntry: null }),
        { type: 'check_failed', canceled: false },
        makeContext(),
      ),
    ).toThrow(/check_entry/);
  });
});

describe('TD-11 approve(02 2.3·3.2, D-37, D-40)', () => {
  // 정상 승인 상황: ③ in_review, 근거 최신, 현재 버전 대상 최신 보고서 pass.
  const reviewing = (overrides: Parameters<typeof makeSnapshot>[0] = {}) =>
    makeSnapshot({ status: 'in_review', basis: CHARACTERS_BASIS, ...overrides });
  const passReport = { id: 'cr_1', verdict: 'pass' as const };
  const warnReport = { id: 'cr_1', verdict: 'warn' as const };
  const approveWith = (
    event: Extract<DocumentEvent, { type: 'approve' }>,
    ctx: Parameters<typeof makeContext>[0] = {},
    doc = reviewing(),
  ) => transitionDocument(doc, event, makeContext({ latestReport: passReport, ...ctx }));
  const effectTypes = (result: ReturnType<typeof transitionDocument>) =>
    result.ok ? result.value.effects.map((e) => e.type) : [];

  it('TD-11 pass 판정은 사유 없이 approved로 가고 승인 버전·Approval을 기록한다', () => {
    const result = approveWith(
      SAMPLE_EVENTS.approve as Extract<DocumentEvent, { type: 'approve' }>,
    );
    expect(result).toEqual({
      ok: true,
      value: {
        next: 'approved',
        effects: [
          { type: 'create_approval', decision: 'approve', reason: null, copyrightReportId: 'cr_1' },
          { type: 'set_approved_version', versionId: 'v_current', contentHash: 'hash_current' },
          { type: 'clear_stale' },
          { type: 'replace_dictionary' },
          { type: 'enqueue_index_jobs', versionId: 'v_current' },
        ],
      },
    });
  });

  it('TD-11 warn 판정은 사유 10자 이상이면 승인하고 사유를 기록한다', () => {
    const reason = '가'.repeat(MIN_WARN_REASON_CHARS);
    const result = approveWith({ type: 'approve', reason }, { latestReport: warnReport });
    expect(MIN_WARN_REASON_CHARS).toBe(10);
    expect(result.ok && result.value.next).toBe('approved');
    expect(result.ok && result.value.effects[0]).toEqual({
      type: 'create_approval',
      decision: 'approve',
      reason,
      copyrightReportId: 'cr_1',
    });
  });

  it('TD-11 ① project_brief는 설정 리비전이 basis와 같으면 승인한다', () => {
    const result = approveWith(
      { type: 'approve' },
      { projectSettingsRev: 3 },
      reviewing({ type: 'project_brief', basis: { project_settings_rev: 3 } }),
    );
    expect(result.ok && result.value.next).toBe('approved');
  });

  it('TD-11 EPISODE_JOB_RUNNING 회차 작업이 실행 중이면 거절한다', () => {
    const result = approveWith({ type: 'approve' }, { hasRunningEpisodeJob: true });
    expect(errorOf(result)).toEqual({ code: 'EPISODE_JOB_RUNNING' });
  });

  it('TD-11 JOB_ALREADY_RUNNING 활성 작업이 있으면 거절한다', () => {
    const result = approveWith({ type: 'approve' }, { hasActiveJob: true });
    expect(errorOf(result)).toEqual({ code: 'JOB_ALREADY_RUNNING' });
  });

  it('TD-11 COPYRIGHT_REPORT_MISSING 현재 버전 대상 보고서가 없으면 거절한다', () => {
    const result = approveWith({ type: 'approve' }, { latestReport: null });
    expect(errorOf(result)).toEqual({ code: 'COPYRIGHT_REPORT_MISSING' });
  });

  it('TD-11 COPYRIGHT_REPORT_MISSING 현재 버전이 없으면 보고서가 있어도 거절한다', () => {
    const result = approveWith({ type: 'approve' }, { currentVersion: null });
    expect(errorOf(result)).toEqual({ code: 'COPYRIGHT_REPORT_MISSING' });
  });

  it('TD-11 COPYRIGHT_BLOCKED 최신 판정이 block이면 거절한다', () => {
    const result = approveWith(
      { type: 'approve' },
      { latestReport: { id: 'cr_2', verdict: 'block' } },
    );
    expect(errorOf(result)).toEqual({ code: 'COPYRIGHT_BLOCKED' });
  });

  it('TD-11 warn 판정은 사유 10자 미만이면 WARN_REASON_REQUIRED', () => {
    const padded = approveWith(
      { type: 'approve', reason: `   ${'가'.repeat(9)}   ` },
      { latestReport: warnReport },
    );
    const missing = approveWith({ type: 'approve' }, { latestReport: warnReport });
    expect(errorOf(padded)).toEqual({
      code: 'WARN_REASON_REQUIRED',
      details: { minLength: 10, actualLength: 9 },
    });
    expect(errorOf(missing)).toEqual({
      code: 'WARN_REASON_REQUIRED',
      details: { minLength: 10, actualLength: 0 },
    });
  });

  it('TD-11 D-109 VERSION_CONFLICT reportId가 현재 버전 최신 보고서와 다르면 G-REPORT보다 먼저 거절한다', () => {
    const stale = approveWith(
      { type: 'approve', reportId: 'cr_old' },
      { latestReport: { id: 'cr_2', verdict: 'block' } },
    );
    const same = approveWith({ type: 'approve', reportId: 'cr_1' }, { latestReport: passReport });
    const missing = approveWith({ type: 'approve', reportId: 'cr_1' }, { latestReport: null });
    expect(errorOf(stale)).toEqual({
      code: 'VERSION_CONFLICT',
      details: { field: 'reportId', current: 'cr_2' },
    });
    expect(same.ok).toBe(true);
    expect(errorOf(missing)).toEqual({
      code: 'VERSION_CONFLICT',
      details: { field: 'reportId', current: null },
    });
  });

  it.each([
    ['warn', warnReport],
    ['pass', passReport],
  ] as const)(
    'TD-11 VALIDATION_ERROR %s 판정 사유 2,000자는 통과하고 2,001자는 거절한다',
    (_, report) => {
      const atMax = approveWith(
        { type: 'approve', reason: 'a'.repeat(MAX_REASON_CHARS) },
        { latestReport: report },
      );
      const over = approveWith(
        { type: 'approve', reason: 'a'.repeat(MAX_REASON_CHARS + 1) },
        { latestReport: report },
      );
      expect(atMax.ok).toBe(true);
      expect(errorOf(over)).toEqual({
        code: 'VALIDATION_ERROR',
        details: {
          fields: [{ field: 'reason', code: 'too_big', message: '2000자를 넘을 수 없습니다.' }],
        },
      });
    },
  );

  it('TD-11 DOCUMENT_DEPENDENCY_NOT_APPROVED 직접 의존이 승인되지 않았으면 거절한다', () => {
    const result = approveWith(
      { type: 'approve' },
      { documents: makeDocuments({ worldbuilding: 'stale' }) },
    );
    expect(errorOf(result)).toEqual({
      code: 'DOCUMENT_DEPENDENCY_NOT_APPROVED',
      details: { documents: ['worldbuilding'] },
    });
  });

  it('TD-11 AC-140-5 DOCUMENT_BASIS_OUTDATED in_review 중 ②가 새로 승인되면 ③ 승인을 거절한다', () => {
    const result = approveWith(
      { type: 'approve' },
      {},
      reviewing({
        basis: { project_brief: 'v_project_brief', worldbuilding: 'v_worldbuilding_old' },
      }),
    );
    expect(errorOf(result)).toEqual({
      code: 'DOCUMENT_BASIS_OUTDATED',
      details: {
        outdated: [
          {
            type: 'worldbuilding',
            basisVersionId: 'v_worldbuilding_old',
            currentApprovedVersionId: 'v_worldbuilding',
          },
        ],
      },
    });
  });

  it('TD-11 DOCUMENT_BASIS_OUTDATED ①은 설정 리비전이 basis와 다르면 거절한다', () => {
    const result = approveWith(
      { type: 'approve' },
      { projectSettingsRev: 4 },
      reviewing({ type: 'project_brief', basis: { project_settings_rev: 3 } }),
    );
    expect(errorOf(result)).toEqual({
      code: 'DOCUMENT_BASIS_OUTDATED',
      details: {
        outdated: [{ type: 'project_brief', basisSettingsRev: 3, currentSettingsRev: 4 }],
      },
    });
  });

  it('TD-11 가드가 여러 개 실패하면 표 순서(G-NO-EPISODE-JOB → G-REPORT → G-REASON → G-DEPS → G-BASIS)의 첫 코드를 낸다', () => {
    const allFail = {
      hasRunningEpisodeJob: true,
      latestReport: warnReport,
      documents: makeDocuments({ worldbuilding: 'draft' }),
    };
    const outdated = reviewing({ basis: null });
    const codes = [
      approveWith({ type: 'approve' }, allFail, outdated),
      approveWith(
        { type: 'approve' },
        { ...allFail, hasRunningEpisodeJob: false, latestReport: null },
        outdated,
      ),
      approveWith({ type: 'approve' }, { ...allFail, hasRunningEpisodeJob: false }, outdated),
      approveWith(
        { type: 'approve', reason: '충분히 긴 승인 사유입니다.' },
        { ...allFail, hasRunningEpisodeJob: false },
        outdated,
      ),
      approveWith({ type: 'approve' }, {}, outdated),
    ].map((result) => errorOf(result)?.code);
    expect(codes).toEqual([
      'EPISODE_JOB_RUNNING',
      'COPYRIGHT_REPORT_MISSING',
      'WARN_REASON_REQUIRED',
      'DOCUMENT_DEPENDENCY_NOT_APPROVED',
      'DOCUMENT_BASIS_OUTDATED',
    ]);
  });

  it('TD-11 첫 승인(직전 승인 해시 null)은 stale 전파·회차 리셋을 하지 않는다', () => {
    const result = approveWith({ type: 'approve' }, {}, reviewing({ approvedContentHash: null }));
    expect(effectTypes(result)).not.toContain('propagate_stale');
    expect(effectTypes(result)).not.toContain('reset_episodes');
  });

  it('TD-11 AC-140-2 승인본으로 되돌린 뒤 재승인(같은 해시)은 전파하지 않는다', () => {
    const result = approveWith(
      { type: 'approve' },
      {},
      reviewing({ approvedVersionId: 'v_old', approvedContentHash: 'hash_current' }),
    );
    expect(result.ok && result.value.next).toBe('approved');
    expect(effectTypes(result)).not.toContain('propagate_stale');
    expect(effectTypes(result)).not.toContain('reset_episodes');
  });

  it('TD-11 새 내용 승인(해시 변경)은 stale 전파와 진행 중 회차 리셋(TE-18)을 더한다', () => {
    const result = approveWith(
      { type: 'approve' },
      {},
      reviewing({ approvedVersionId: 'v_old', approvedContentHash: 'hash_old' }),
    );
    expect(result.ok && result.value.effects.slice(-2)).toEqual([
      { type: 'propagate_stale', source: 'characters' },
      { type: 'reset_episodes' },
    ]);
  });

  it('TD-11 AC-142-1 재확인 승인(내용 유지)은 stale을 해소하고 하위로 전파하지 않는다', () => {
    const result = approveWith(
      { type: 'approve' },
      {},
      reviewing({
        approvedVersionId: 'v_current',
        approvedContentHash: 'hash_current',
        checkEntry: 'stale',
        staleReason: 'upstream_changed',
        staleSourceDocumentType: 'worldbuilding',
      }),
    );
    expect(result.ok && result.value.next).toBe('approved');
    expect(effectTypes(result)).toEqual([
      'create_approval',
      'set_approved_version',
      'clear_stale',
      'replace_dictionary',
    ]);
  });

  it('TD-11 FR-160 ②③ 승인은 내용이 같아도 설정 사전 교체 효과를 낸다, 그 밖의 문서는 내지 않는다', () => {
    const same = { approvedVersionId: 'v_old', approvedContentHash: 'hash_current' };
    expect(effectTypes(approveWith({ type: 'approve' }, {}, reviewing(same)))).toContain(
      'replace_dictionary',
    );
    const brief = approveWith(
      { type: 'approve' },
      { projectSettingsRev: 3 },
      reviewing({ ...same, type: 'project_brief', basis: { project_settings_rev: 3 } }),
    );
    expect(brief.ok && brief.value.next).toBe('approved');
    expect(effectTypes(brief)).not.toContain('replace_dictionary');
  });

  it('TD-11 J10·J11 등록은 승인 내용 해시가 바뀔 때(첫 승인 포함)만 낸다', () => {
    const first = approveWith({ type: 'approve' }, {}, reviewing({ approvedContentHash: null }));
    expect(first.ok && first.value.effects).toContainEqual({
      type: 'enqueue_index_jobs',
      versionId: 'v_current',
    });
    const changed = approveWith({ type: 'approve' }, {}, reviewing({ approvedContentHash: 'old' }));
    expect(effectTypes(changed)).toContain('enqueue_index_jobs');
    const same = approveWith(
      { type: 'approve' },
      {},
      reviewing({ approvedVersionId: 'v_old', approvedContentHash: 'hash_current' }),
    );
    expect(effectTypes(same)).not.toContain('enqueue_index_jobs');
  });
});

describe('TD-13 upstream_approved_changed(02 2.3·3.2, FR-140)', () => {
  const upstream = (source: DocumentType): DocumentEvent => ({
    type: 'upstream_approved_changed',
    source,
  });

  it('TD-13 approved 하위 문서는 stale(upstream_changed, source = 변경 문서)', () => {
    const result = transitionDocument(
      makeSnapshot({ type: 'characters', status: 'approved' }),
      upstream('worldbuilding'),
      makeContext(),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        next: 'stale',
        effects: [
          {
            type: 'set_stale',
            reason: 'upstream_changed',
            source: { documentType: 'worldbuilding' },
          },
        ],
      },
    });
  });

  it('TD-13 전이적 하위(①→⑤)도 대상이다', () => {
    const result = transitionDocument(
      makeSnapshot({ type: 'episode_outline', status: 'approved' }),
      upstream('project_brief'),
      makeContext(),
    );
    expect(result.ok && result.value.next).toBe('stale');
  });

  it('TD-13 AC-140-3 이미 stale이면 상태 그대로, stale_source만 갱신', () => {
    const result = transitionDocument(
      makeSnapshot({
        type: 'episode_outline',
        status: 'stale',
        staleReason: 'upstream_changed',
        staleSourceDocumentType: 'arc_structure',
      }),
      upstream('worldbuilding'),
      makeContext(),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        next: 'stale',
        effects: [
          {
            type: 'set_stale',
            reason: 'upstream_changed',
            source: { documentType: 'worldbuilding' },
          },
        ],
      },
    });
  });

  it('TD-13 D-619 plan_revision 사유의 stale은 사유·출처를 유지한다(D-35)', () => {
    const result = transitionDocument(
      makeSnapshot({
        type: 'episode_outline',
        status: 'stale',
        staleReason: 'plan_revision',
        staleSourcePlanRevisionId: 'pr_1',
      }),
      upstream('arc_structure'),
      makeContext(),
    );
    expect(result).toEqual({ ok: true, value: { next: 'stale', effects: [] } });
  });

  it.each([
    ['worldbuilding', 'characters'],
    ['characters', 'characters'],
    ['project_brief', 'characters'],
    ['arc_structure', 'style_guide'],
  ] as const)(
    'TD-13 EC-DOC-04 DOCUMENT_INVALID_TRANSITION 하위 아님(%s 대상, 변경 %s)은 거절',
    (type, source) => {
      const result = transitionDocument(
        makeSnapshot({ type, status: 'approved' }),
        upstream(source),
        makeContext(),
      );
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'DOCUMENT_INVALID_TRANSITION',
          details: { status: 'approved', event: 'upstream_approved_changed', type },
        },
      });
    },
  );

  it('TD-13 시스템 이벤트는 G-NOJOB을 보지 않는다(D-612)', () => {
    const result = transitionDocument(
      makeSnapshot({ type: 'characters', status: 'approved' }),
      upstream('worldbuilding'),
      makeContext({ hasActiveJob: true }),
    );
    expect(result.ok).toBe(true);
  });
});

describe('TD-14 project_settings_changed(02 2.3·3.3, D-42, D-614)', () => {
  it('TD-14 approved ①은 stale(project_settings_changed, 출처 없음)', () => {
    const result = transitionDocument(
      makeSnapshot({ type: 'project_brief', status: 'approved' }),
      SAMPLE_EVENTS.project_settings_changed,
      makeContext(),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        next: 'stale',
        effects: [{ type: 'set_stale', reason: 'project_settings_changed', source: null }],
      },
    });
  });

  it.each(DOCUMENT_TYPES.filter((t) => t !== 'project_brief'))(
    'TD-14 DOCUMENT_INVALID_TRANSITION ①이 아닌 %s는 거절',
    (type) => {
      const result = transitionDocument(
        makeSnapshot({ type, status: 'approved' }),
        SAMPLE_EVENTS.project_settings_changed,
        makeContext(),
      );
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'DOCUMENT_INVALID_TRANSITION',
          details: { status: 'approved', event: 'project_settings_changed', type },
        },
      });
    },
  );

  it.each(DOCUMENT_STATUSES.filter((s) => s !== 'approved'))(
    'TD-14 DOCUMENT_INVALID_TRANSITION 비승인(%s) ①은 거절',
    (status) => {
      const result = transitionDocument(
        makeSnapshot({ type: 'project_brief', status }),
        SAMPLE_EVENTS.project_settings_changed,
        makeContext(),
      );
      expect(!result.ok && result.error.code).toBe('DOCUMENT_INVALID_TRANSITION');
    },
  );
});

describe('TD-15 plan_revision_approved(02 2.3, TP-03, D-35)', () => {
  const event: DocumentEvent = { type: 'plan_revision_approved', planRevisionId: 'pr_2' };
  const expected = {
    ok: true,
    value: {
      next: 'stale',
      effects: [{ type: 'set_stale', reason: 'plan_revision', source: { planRevisionId: 'pr_2' } }],
    },
  };

  it.each([
    ['arc_structure', 'approved'],
    ['arc_structure', 'stale'],
    ['episode_outline', 'approved'],
    ['episode_outline', 'stale'],
  ] as const)('TD-15 %s %s → stale(plan_revision, source = PlanRevision)', (type, status) => {
    const result = transitionDocument(
      makeSnapshot({
        type,
        status,
        ...(status === 'stale'
          ? {
              staleReason: 'upstream_changed' as const,
              staleSourceDocumentType: 'characters' as const,
            }
          : {}),
      }),
      event,
      makeContext(),
    );
    expect(result).toEqual(expected);
  });

  it('TD-15 AC-141-2 이미 plan_revision stale이어도 새 조정 ID로 덮어쓴다', () => {
    const result = transitionDocument(
      makeSnapshot({
        type: 'arc_structure',
        status: 'stale',
        staleReason: 'plan_revision',
        staleSourcePlanRevisionId: 'pr_1',
      }),
      event,
      makeContext(),
    );
    expect(result).toEqual(expected);
  });

  it.each(['project_brief', 'worldbuilding', 'characters', 'style_guide'] as const)(
    'TD-15 DOCUMENT_INVALID_TRANSITION ④⑤가 아닌 %s는 거절',
    (type) => {
      const result = transitionDocument(
        makeSnapshot({ type, status: 'approved' }),
        event,
        makeContext(),
      );
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'DOCUMENT_INVALID_TRANSITION',
          details: { status: 'approved', event: 'plan_revision_approved', type },
        },
      });
    },
  );
});

// 14 4.1 합격 기준 "전이 표의 모든 행 × 모든 가드 실패 조건 1개 이상"을 한 표로 점검한다(D-624).
// 행별 상세 케이스는 위 describe에 있고, 이 표는 빠진 조합이 없는지 명세 가드 열과 대조한다.
describe('가드 실패 행렬(02 2.3 가드 열, 14 4.1, D-624)', () => {
  interface GuardCase {
    row: string;
    guard: string;
    code: ErrorCode;
    run: () => ReturnType<typeof transitionDocument>;
  }

  const inReview = makeSnapshot({ status: 'in_review', basis: CHARACTERS_BASIS });
  const staleDoc = makeSnapshot({
    status: 'stale',
    approvedVersionId: 'v_current',
    staleReason: 'upstream_changed',
    staleSourceDocumentType: 'worldbuilding',
  });
  const passReport = { id: 'cr_1', verdict: 'pass' as const };
  const warnReport = { id: 'cr_1', verdict: 'warn' as const };
  const depsDraft = makeDocuments({ worldbuilding: 'draft' });
  const approve = (ctx: Parameters<typeof makeContext>[0], doc = inReview, reason?: string) =>
    transitionDocument(
      doc,
      reason === undefined ? { type: 'approve' } : { type: 'approve', reason },
      makeContext({ latestReport: passReport, ...ctx }),
    );

  const cases: GuardCase[] = [
    {
      row: 'TD-01',
      guard: 'G-NOJOB',
      code: 'JOB_ALREADY_RUNNING',
      run: () =>
        transitionDocument(
          makeSnapshot(),
          SAMPLE_EVENTS.generate_requested,
          makeContext({ hasActiveJob: true }),
        ),
    },
    {
      row: 'TD-01',
      guard: 'G-DEPS',
      code: 'DOCUMENT_DEPENDENCY_NOT_APPROVED',
      run: () =>
        transitionDocument(
          makeSnapshot(),
          SAMPLE_EVENTS.generate_requested,
          makeContext({ documents: depsDraft }),
        ),
    },
    {
      row: 'TD-01',
      guard: 'CONTENT_EMPTY',
      code: 'CONTENT_EMPTY',
      run: () =>
        transitionDocument(
          makeSnapshot({ currentVersionId: null }),
          { type: 'generate_requested', mode: 'revise' },
          makeContext({ currentVersion: null }),
        ),
    },
    {
      row: 'TD-05',
      guard: 'G-NOJOB',
      code: 'JOB_ALREADY_RUNNING',
      run: () =>
        transitionDocument(
          makeSnapshot({ status: 'approved' }),
          SAMPLE_EVENTS.reverted,
          makeContext({ hasActiveJob: true }),
        ),
    },
    {
      row: 'TD-05',
      guard: '본문 길이',
      code: 'VALIDATION_ERROR',
      run: () =>
        transitionDocument(
          makeSnapshot({ status: 'stale' }),
          { type: 'reverted', charCount: MAX_DOCUMENT_CHARS + 1 },
          makeContext(),
        ),
    },
    {
      row: 'TD-06',
      guard: 'G-NOJOB',
      code: 'JOB_ALREADY_RUNNING',
      run: () =>
        transitionDocument(
          makeSnapshot(),
          SAMPLE_EVENTS.submit,
          makeContext({ hasActiveJob: true }),
        ),
    },
    {
      row: 'TD-06',
      guard: 'G-NONEMPTY',
      code: 'CONTENT_EMPTY',
      run: () =>
        transitionDocument(
          makeSnapshot(),
          SAMPLE_EVENTS.submit,
          makeContext({ currentVersion: { id: 'v_current', charCount: 0, contentHash: 'h0' } }),
        ),
    },
    {
      row: 'TD-06',
      guard: 'G-DEPS',
      code: 'DOCUMENT_DEPENDENCY_NOT_APPROVED',
      run: () =>
        transitionDocument(
          makeSnapshot(),
          SAMPLE_EVENTS.submit,
          makeContext({ documents: depsDraft }),
        ),
    },
    {
      row: 'TD-06',
      guard: 'G-NOT-BLOCKED-HASH',
      code: 'BLOCKED_CONTENT_UNCHANGED',
      run: () =>
        transitionDocument(
          makeSnapshot(),
          SAMPLE_EVENTS.submit,
          makeContext({ blockedContentHashes: ['hash_current'] }),
        ),
    },
    {
      row: 'TD-07',
      guard: 'G-NOJOB',
      code: 'JOB_ALREADY_RUNNING',
      run: () =>
        transitionDocument(staleDoc, SAMPLE_EVENTS.reconfirm, makeContext({ hasActiveJob: true })),
    },
    {
      row: 'TD-07',
      guard: 'RECONFIRM_NOT_ALLOWED',
      code: 'RECONFIRM_NOT_ALLOWED',
      run: () =>
        transitionDocument(
          makeSnapshot({
            type: 'arc_structure',
            status: 'stale',
            staleReason: 'plan_revision',
            staleSourcePlanRevisionId: 'pr_1',
          }),
          SAMPLE_EVENTS.reconfirm,
          makeContext(),
        ),
    },
    {
      row: 'TD-07',
      guard: 'G-DEPS',
      code: 'DOCUMENT_DEPENDENCY_NOT_APPROVED',
      run: () =>
        transitionDocument(
          staleDoc,
          SAMPLE_EVENTS.reconfirm,
          makeContext({ documents: depsDraft }),
        ),
    },
    {
      row: 'TD-11',
      guard: 'G-NOJOB',
      code: 'JOB_ALREADY_RUNNING',
      run: () => approve({ hasActiveJob: true }),
    },
    {
      row: 'TD-11',
      guard: 'G-NO-EPISODE-JOB',
      code: 'EPISODE_JOB_RUNNING',
      run: () => approve({ hasRunningEpisodeJob: true }),
    },
    {
      row: 'TD-11',
      guard: 'G-REPORT',
      code: 'COPYRIGHT_REPORT_MISSING',
      run: () => approve({ latestReport: null }),
    },
    {
      row: 'TD-11',
      guard: 'G-REPORT',
      code: 'COPYRIGHT_BLOCKED',
      run: () => approve({ latestReport: { id: 'cr_2', verdict: 'block' } }),
    },
    {
      row: 'TD-11',
      guard: 'G-REASON',
      code: 'WARN_REASON_REQUIRED',
      run: () =>
        approve({ latestReport: warnReport }, inReview, '가'.repeat(MIN_WARN_REASON_CHARS - 1)),
    },
    {
      row: 'TD-11',
      guard: 'G-REASON',
      code: 'VALIDATION_ERROR',
      run: () => approve({ latestReport: warnReport }, inReview, 'a'.repeat(MAX_REASON_CHARS + 1)),
    },
    {
      row: 'TD-11',
      guard: 'G-DEPS',
      code: 'DOCUMENT_DEPENDENCY_NOT_APPROVED',
      run: () => approve({ documents: depsDraft }),
    },
    {
      row: 'TD-11',
      guard: 'G-BASIS',
      code: 'DOCUMENT_BASIS_OUTDATED',
      run: () => approve({}, makeSnapshot({ status: 'in_review', basis: null })),
    },
    {
      row: 'TD-12',
      guard: 'G-NOJOB',
      code: 'JOB_ALREADY_RUNNING',
      run: () =>
        transitionDocument(
          inReview,
          SAMPLE_EVENTS.request_changes,
          makeContext({ hasActiveJob: true }),
        ),
    },
    {
      row: 'TD-12',
      guard: 'reason 길이',
      code: 'VALIDATION_ERROR',
      run: () =>
        transitionDocument(
          inReview,
          { type: 'request_changes', reason: 'a'.repeat(MAX_REASON_CHARS + 1) },
          makeContext(),
        ),
    },
    // TD-13~TD-15의 가드는 대상 판정이라 거짓이면 그 문서에 정의된 전이가 없다(D-614).
    {
      row: 'TD-13',
      guard: '전이적 하위',
      code: 'DOCUMENT_INVALID_TRANSITION',
      run: () =>
        transitionDocument(
          makeSnapshot({ type: 'worldbuilding', status: 'approved' }),
          { type: 'upstream_approved_changed', source: 'characters' },
          makeContext(),
        ),
    },
    {
      row: 'TD-14',
      guard: '문서 type',
      code: 'DOCUMENT_INVALID_TRANSITION',
      run: () =>
        transitionDocument(
          makeSnapshot({ status: 'approved' }),
          SAMPLE_EVENTS.project_settings_changed,
          makeContext(),
        ),
    },
    {
      row: 'TD-15',
      guard: '문서 type',
      code: 'DOCUMENT_INVALID_TRANSITION',
      run: () =>
        transitionDocument(
          makeSnapshot({ status: 'stale', staleReason: 'upstream_changed' }),
          SAMPLE_EVENTS.plan_revision_approved,
          makeContext(),
        ),
    },
  ];

  it.each(cases.map((c) => [c.row, c.code, c.guard, c] as const))(
    '%s %s 가드 %s 하나만 실패하면 그 코드를 낸다',
    (_row, code, _guard, c) => {
      expect(errorOf(c.run())?.code).toBe(code);
    },
  );

  // 명세 가드 열의 가드 ID(`G-*`)·직접 적힌 에러 코드를 행마다 뽑아 행렬이 모두 덮는지 본다.
  it('D-624 전이 표 가드 열의 가드 ID·에러 코드마다 행렬 케이스가 1개 이상 있다', () => {
    const rows = parseMarkdownTable(readSpecSection('spec/02-state-machines.md', '### 2.3'));
    const missing = rows.flatMap((row) => {
      const tokens = new Set(
        [...row[3]!.matchAll(/`(G-[A-Z-]+|[A-Z][A-Z_]+)`/g)].map((m) => m[1]!),
      );
      const covered = new Set(cases.filter((c) => c.row === row[0]).map((c) => c.guard));
      return [...tokens].filter((token) => !covered.has(token)).map((t) => `${row[0]!} ${t}`);
    });
    expect(missing).toEqual([]);
  });

  it('D-624 가드 실패가 있는 행은 TD-01·05·06·07·11·12·13·14·15다(TD-08·09 불일치는 전이 없이 저장만)', () => {
    expect([...new Set(cases.map((c) => c.row))]).toEqual([
      'TD-01',
      'TD-05',
      'TD-06',
      'TD-07',
      'TD-11',
      'TD-12',
      'TD-13',
      'TD-14',
      'TD-15',
    ]);
  });

  it('TD-06 G-NOJOB이 다른 가드 실패보다 먼저다(02 1.3-2)', () => {
    const allFail = makeContext({
      hasActiveJob: true,
      currentVersion: { id: 'v_current', charCount: 0, contentHash: 'hash_current' },
      documents: depsDraft,
      blockedContentHashes: ['hash_current'],
    });
    expect(errorOf(transitionDocument(makeSnapshot(), SAMPLE_EVENTS.submit, allFail))?.code).toBe(
      'JOB_ALREADY_RUNNING',
    );
  });

  it('TD-11 G-NOJOB이 G-REPORT·G-REASON·G-DEPS·G-BASIS 실패보다 먼저다(02 1.3-2)', () => {
    const result = approve(
      { hasActiveJob: true, latestReport: null, documents: depsDraft },
      makeSnapshot({ status: 'in_review', basis: null }),
    );
    expect(errorOf(result)?.code).toBe('JOB_ALREADY_RUNNING');
  });
});

// 02 9.2 에러 코드 중 문서 전이(TD-xx·`문서:`·2.3 가드 열의 가드 ID)에 걸리는 코드가 모두 테스트 이름에 나오는지 본다.
describe('에러 코드 추적(02 9.2, 14 4.1, D-624)', () => {
  it('D-624 문서 전이 에러 코드가 모두 테스트 이름에 1회 이상 나온다', ({ task }) => {
    const transitionRows = parseMarkdownTable(
      readSpecSection('spec/02-state-machines.md', '### 2.3'),
    );
    const documentGuards = new Set(
      transitionRows.flatMap((row) => [...row[3]!.matchAll(/`(G-[A-Z-]+)`/g)].map((m) => m[1]!)),
    );
    const codeRows = parseMarkdownTable(readSpecSection('spec/02-state-machines.md', '### 9.2'));
    const documentCodes = codeRows
      .filter(([, , , where]) => {
        const cell = where!;
        return (
          /TD-\d{2}/.test(cell) ||
          cell.startsWith('문서:') ||
          [...cell.matchAll(/`(G-[A-Z-]+)`/g)].some((m) => documentGuards.has(m[1]!))
        );
      })
      .map(([code]) => code!.replaceAll('`', ''));

    const names: string[] = [];
    const collect = (tasks: readonly { name: string; tasks?: readonly unknown[] }[]) => {
      for (const t of tasks) {
        names.push(t.name);
        if (t.tasks) collect(t.tasks as typeof tasks);
      }
    };
    collect(task.file.tasks);

    expect(documentCodes).toEqual(
      expect.arrayContaining([
        'DOCUMENT_INVALID_TRANSITION',
        'JOB_ALREADY_RUNNING',
        'EPISODE_JOB_RUNNING',
        'DOCUMENT_DEPENDENCY_NOT_APPROVED',
        'DOCUMENT_BASIS_OUTDATED',
        'RECONFIRM_NOT_ALLOWED',
        'CONTENT_EMPTY',
        'BLOCKED_CONTENT_UNCHANGED',
        'COPYRIGHT_REPORT_MISSING',
        'COPYRIGHT_BLOCKED',
        'WARN_REASON_REQUIRED',
      ]),
    );
    expect(documentCodes).not.toContain('WRITING_GATE_CLOSED');
    expect(documentCodes.filter((code) => !names.some((name) => name.includes(code)))).toEqual([]);
  });
});
