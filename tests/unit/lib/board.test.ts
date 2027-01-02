// 문서 보드 표시 규칙(11 5.3·2.4·6.4·6.11, 03 FR-141·142·150·151). 순수 함수만 본다.
import { describe, expect, it } from 'vitest';

import {
  type BoardDocument,
  type BoardProject,
  boardBanners,
  cardAction,
  formatElapsed,
  isFreshBoard,
  jobLabel,
  jobProgressLine,
  resolutionHint,
  staleLine,
  versionLine,
  writingGateBanner,
} from '@/lib/ui/board';
import { DOCUMENT_TYPE_CODES, type DocumentTypeCode } from '@/lib/ui/version-labels';

const DEPS: Record<DocumentTypeCode, DocumentTypeCode[]> = {
  project_brief: [],
  worldbuilding: ['project_brief'],
  characters: ['project_brief', 'worldbuilding'],
  arc_structure: ['project_brief', 'worldbuilding', 'characters'],
  episode_outline: ['arc_structure', 'characters'],
  style_guide: ['project_brief', 'characters'],
};

type Status = BoardDocument['status'];

const doc = (
  type: DocumentTypeCode,
  patch: Partial<BoardDocument> = {},
  statuses: Partial<Record<DocumentTypeCode, Status>> = {},
): BoardDocument => ({
  id: `00000000-0000-4000-8000-00000000000${String(DOCUMENT_TYPE_CODES.indexOf(type))}`,
  type,
  status: 'draft',
  currentVersionNo: null,
  approvedVersionNo: null,
  verdict: 'unchecked',
  stale: null,
  activeJob: null,
  dependencies: DEPS[type].map((dep) => ({ type: dep, status: statuses[dep] ?? 'draft' })),
  structureWarningCount: 0,
  nextAction: 'generate',
  updatedAt: '2027-01-01T00:00:00.000Z',
  ...patch,
});

const project = (patch: Partial<BoardProject> = {}): BoardProject => ({
  archivedAt: null,
  lockedCount: 0,
  totalEpisodes: 100,
  activePlanRevision: null,
  writingGate: { open: true, blockingDocuments: [] },
  documents: DOCUMENT_TYPE_CODES.map((type) => doc(type)),
  inputFilter: {
    verdict: null,
    findingCount: 0,
    reportId: null,
    dismissed: false,
    firstFinding: null,
  },
  ...patch,
});

const WARN_INPUT_FILTER: BoardProject['inputFilter'] = {
  verdict: 'warn',
  findingCount: 2,
  reportId: 'rep-1',
  dismissed: false,
  firstFinding: { name: '나 혼자만 레벨업', field: 'keywords' },
};

describe('카드 다음 행동(03 FR-150)', () => {
  it('AC-150-1 ① approved, ②③ 버전 없음 → ② "AI 생성", ③ "② 승인 후 가능"', () => {
    const statuses = { project_brief: 'approved' } as const;
    expect(cardAction(doc('worldbuilding', {}, statuses), false)).toEqual({
      kind: 'generate',
      label: 'AI 생성',
    });
    expect(cardAction(doc('characters', {}, statuses), false)).toEqual({
      kind: 'blocked',
      label: '② 승인 후 가능',
    });
  });

  it('FR-150 서버 nextAction → 버튼 문구, 보관 프로젝트는 "열기"만', () => {
    const base = { currentVersionNo: 1 };
    expect(cardAction(doc('project_brief', { ...base, nextAction: 'submit' }), false).label).toBe(
      '검토 요청',
    );
    expect(cardAction(doc('project_brief', { ...base, nextAction: 'review' }), false).label).toBe(
      '검토·승인',
    );
    expect(
      cardAction(doc('project_brief', { ...base, nextAction: 'resolve_stale' }), false).label,
    ).toBe('재검토');
    expect(
      cardAction(doc('project_brief', { ...base, nextAction: 'resolve_block' }), false).label,
    ).toBe('수정하기');
    expect(cardAction(doc('project_brief', { nextAction: 'generate' }), true)).toEqual({
      kind: 'open',
      label: '열기',
    });
  });

  it('FR-150 wait_check → "진행 중…" + 취소 대상 작업', () => {
    const activeJob = {
      id: 'job-1',
      type: 'copyright_check',
      status: 'running',
      createdAt: '2027-01-01T00:00:00.000Z',
      startedAt: '2027-01-01T00:00:00.000Z',
      cancelRequested: false,
      mode: null,
    };
    expect(
      cardAction(doc('project_brief', { nextAction: 'wait_check', activeJob }), false),
    ).toEqual({ kind: 'wait', label: '진행 중…', jobId: 'job-1', cancelRequested: false });
  });
});

describe('버전·stale 한 줄(11 5.3·6.4)', () => {
  it('FR-150 버전 줄', () => {
    expect(versionLine({ currentVersionNo: null, approvedVersionNo: null })).toBe('버전 없음');
    expect(versionLine({ currentVersionNo: 2, approvedVersionNo: null })).toBe('v2');
    expect(versionLine({ currentVersionNo: 5, approvedVersionNo: 4 })).toBe('v5 · 승인본 v4');
  });

  it('AC-141-1 upstream_changed는 "②(세계관 설정)" 포함', () => {
    expect(
      staleLine({
        reason: 'upstream_changed',
        source: { kind: 'document', docType: 'worldbuilding' },
        reconfirmAllowed: true,
      }),
    ).toBe('②(세계관 설정)이 새 내용으로 승인됨');
    expect(
      staleLine({
        reason: 'upstream_changed',
        source: { kind: 'document', docType: 'project_brief' },
        reconfirmAllowed: true,
      }),
    ).toBe('①(작품 기획서)가 새 내용으로 승인됨');
    expect(
      staleLine({
        reason: 'project_settings_changed',
        source: { kind: 'project_settings', settingsRev: 2 },
        reconfirmAllowed: true,
      }),
    ).toBe('프로젝트 설정이 바뀜');
  });
});

describe('해소 순서 안내(03 FR-142)', () => {
  it('FR-142 의존이 모두 승인이면 "지금 처리할 수 있음", 아니면 위상 순서상 첫 미승인', () => {
    const stale = {
      status: 'stale' as const,
      currentVersionNo: 2,
      approvedVersionNo: 2,
    };
    expect(
      resolutionHint(
        doc('characters', stale, { project_brief: 'approved', worldbuilding: 'approved' }),
      ),
    ).toEqual({ ready: true, text: '지금 처리할 수 있음' });
    expect(
      resolutionHint(
        doc('arc_structure', stale, { project_brief: 'approved', characters: 'stale' }),
      ),
    ).toEqual({ ready: false, text: '② 해소 후 처리할 수 있습니다' });
    expect(resolutionHint(doc('project_brief', { status: 'approved' }))).toBeNull();
    expect(resolutionHint(doc('worldbuilding'))).toBeNull();
  });
});

describe('작업 진행 표시(11 6.11·9.2)', () => {
  it('FR-150 작업 라벨, 색인 작업은 숨김, revise는 "AI 수정 중"', () => {
    expect(jobLabel({ type: 'document_generation', mode: 'generate' })).toBe('AI 생성 중');
    expect(jobLabel({ type: 'document_generation', mode: 'revise' })).toBe('AI 수정 중');
    expect(jobLabel({ type: 'text_index', mode: null })).toBeNull();
  });

  it('FR-150 경과 시간 "18초"·"2분 05초", 시작 전 "대기 중"', () => {
    const now = Date.parse('2027-01-01T00:02:05.000Z');
    expect(formatElapsed('2027-01-01T00:01:47.000Z', now)).toBe('18초');
    expect(formatElapsed('2027-01-01T00:00:00.000Z', now)).toBe('2분 05초');
    const job = {
      id: 'j',
      type: 'copyright_check',
      status: 'queued',
      createdAt: '2027-01-01T00:00:00.000Z',
      startedAt: null,
      cancelRequested: false,
      mode: null,
    };
    expect(jobProgressLine(job, now)).toBe('저작권 검사 중 · 대기 중');
  });
});

describe('집필 게이트 배너(03 FR-151)', () => {
  it('AC-151-3 열림 문구', () => {
    expect(writingGateBanner({ open: true, blockingDocuments: [] }, false)).toEqual({
      kind: 'open',
      text: '집필 게이트 열림 — 회차를 작성할 수 있습니다',
    });
  });

  it('AC-151-1 확정 회차 0 → 닫힘 문구와 남은 문서', () => {
    expect(
      writingGateBanner(
        {
          open: false,
          blockingDocuments: [
            { type: 'arc_structure', status: 'in_review' },
            { type: 'episode_outline', status: 'draft' },
            { type: 'style_guide', status: 'draft' },
          ],
        },
        false,
      ).text,
    ).toBe(
      '기획 문서 6종을 모두 승인하면 회차 작성을 시작할 수 있습니다 (남은 문서: ④ 검토 대기, ⑤ 초안, ⑥ 초안)',
    );
  });

  it('AC-151-2 확정 회차 ≥ 1 → "집필 일시 정지", 여러 개면 "외 n개"', () => {
    expect(
      writingGateBanner(
        { open: false, blockingDocuments: [{ type: 'worldbuilding', status: 'draft' }] },
        true,
      ),
    ).toEqual({
      kind: 'paused',
      text: '집필 일시 정지 — ②가 수정 중입니다. ②를 다시 승인하면 이어서 작성할 수 있습니다.',
    });
    expect(
      writingGateBanner(
        {
          open: false,
          blockingDocuments: [
            { type: 'worldbuilding', status: 'draft' },
            { type: 'characters', status: 'stale' },
          ],
        },
        true,
      ).text,
    ).toContain('② 외 1개가 수정 중입니다');
  });
});

describe('배너 우선순위(11 2.4)', () => {
  it('FR-151 FR-412 보관 > 워커 > 실시간 끊김 > 조정 반영 > 조정안 > 게이트 > 입력 필터 순서', () => {
    const banners = boardBanners(
      project({
        archivedAt: '2027-01-01T00:00:00.000Z',
        inputFilter: WARN_INPUT_FILTER,
        activePlanRevision: { id: 'r1', status: 'proposed', newTotal: 120 },
        documents: DOCUMENT_TYPE_CODES.map((type) =>
          type === 'arc_structure'
            ? doc(type, {
                status: 'stale',
                stale: {
                  reason: 'plan_revision',
                  source: { kind: 'plan_revision', revisionId: 'r0' },
                  reconfirmAllowed: false,
                },
              })
            : doc(type),
        ),
      }),
      { workerMissing: true, offline: true, screen: 'board' },
    );
    expect(banners.map((banner) => banner.id)).toEqual([
      'archived',
      'worker',
      'offline',
      'plan-revision-stale',
      'plan-revision',
      'gate',
      'input-filter',
    ]);
    const revision = banners.find((banner) => banner.id === 'plan-revision');
    expect(revision).toMatchObject({ text: '총 회차 조정안 검토 대기(100화 → 120화)' });
  });

  it('FR-151 보드 밖 화면은 공통 배너(1~3)만', () => {
    expect(
      boardBanners(project({ inputFilter: WARN_INPUT_FILTER }), {
        workerMissing: false,
        offline: false,
        screen: 'other',
      }),
    ).toEqual([]);
  });

  it('AC-412-2 입력 필터 배너는 warn ∧ 숨기지 않음일 때만', () => {
    const ids = (inputFilter: BoardProject['inputFilter']) =>
      boardBanners(project({ inputFilter }), {
        workerMissing: false,
        offline: false,
        screen: 'board',
      }).map((banner) => banner.id);
    expect(ids(WARN_INPUT_FILTER)).toContain('input-filter');
    expect(ids({ ...WARN_INPUT_FILTER, dismissed: true })).not.toContain('input-filter');
    expect(ids({ ...WARN_INPUT_FILTER, verdict: 'pass', findingCount: 0 })).not.toContain(
      'input-filter',
    );
  });

  it('AC-105-2 6종 모두 버전 없음 → 빈 보드(① 강조)', () => {
    expect(isFreshBoard(project().documents)).toBe(true);
    expect(isFreshBoard([doc('project_brief', { currentVersionNo: 1 })])).toBe(false);
  });
});
