// 문서 에디터 클라이언트 표시 규칙(11 5.4·7.1·8.4·9.6, 03 FR-124·152, D-161). 순수 함수만 본다.
import { describe, expect, it } from 'vitest';

import { countCodePoints } from '@/lib/text';
import {
  CLIENT_DISABLED_MESSAGES,
  type DocumentAction,
  documentDraftKey,
  draftRestoreMessage,
  type EditorClientState,
  type EditorDocument,
  formatLengthLine,
  isDirty,
  isEditorReadOnly,
  lengthStatus,
  needsFirstEditConfirm,
  outlineSections,
  parseDraft,
  restorableDraft,
  revertButtonState,
  toolbarButtonState,
  unplacedWarnings,
  visibleToolbarButtons,
} from '@/lib/ui/document-editor';

const ALL_ALLOWED: DocumentAction[] = [
  'generate',
  'revise',
  'edit',
  'revert',
  'submit',
  'reconfirm',
  'approve',
  'request_changes',
  'cancel_job',
];

const server = (
  allowedActions: DocumentAction[] = ALL_ALLOWED,
  disabledReasons: EditorDocument['disabledReasons'] = {},
): Pick<EditorDocument, 'allowedActions' | 'disabledReasons'> => ({
  allowedActions,
  disabledReasons,
});

const client = (patch: Partial<EditorClientState> = {}): EditorClientState => ({
  pending: false,
  dirty: false,
  overLimit: false,
  remoteNewer: false,
  refetchPending: false,
  ...patch,
});

type VisibleInput = Parameters<typeof visibleToolbarButtons>[0];
const visibleDoc = (patch: Partial<VisibleInput> = {}): VisibleInput => ({
  status: 'draft',
  currentVersionNo: 1,
  stale: null,
  activeJob: null,
  ...patch,
});

describe('FR-152 상태별 보이는 버튼(11 7.1-3)', () => {
  it('FR-152 draft + 버전 있음: 저장·AI 생성·AI 수정 요청·검토 요청', () => {
    expect(visibleToolbarButtons(visibleDoc(), false)).toEqual([
      'save',
      'generate',
      'revise',
      'submit',
    ]);
  });

  it('FR-152 draft + 버전 없음: AI 수정 요청·검토 요청을 두지 않는다', () => {
    expect(visibleToolbarButtons(visibleDoc({ currentVersionNo: null }), false)).toEqual([
      'save',
      'generate',
    ]);
  });

  it('FR-152 in_review: 수정 요청·승인이 보인다', () => {
    expect(visibleToolbarButtons(visibleDoc({ status: 'in_review' }), false)).toEqual([
      'save',
      'generate',
      'revise',
      'request_changes',
      'approve',
    ]);
  });

  it('AC-152-1 blocked: 승인 버튼은 보인다(활성 여부는 서버 값)', () => {
    expect(visibleToolbarButtons(visibleDoc({ status: 'blocked' }), false)).toContain('approve');
  });

  it('AC-152-3 stale(plan_revision)에는 "내용 유지하고 재확인" 버튼이 없다', () => {
    const planRevision = visibleDoc({
      status: 'stale',
      stale: {
        reason: 'plan_revision',
        source: { kind: 'plan_revision', revisionId: 'pr_1' },
        reconfirmAllowed: false,
      },
    });
    const upstream = visibleDoc({
      status: 'stale',
      stale: {
        reason: 'upstream_changed',
        source: { kind: 'document', docType: 'worldbuilding' },
        reconfirmAllowed: true,
      },
    });
    expect(visibleToolbarButtons(planRevision, false)).not.toContain('reconfirm');
    expect(visibleToolbarButtons(upstream, false)).toContain('reconfirm');
  });

  it('AC-152-2 활성 작업이 있으면 취소 버튼이 보인다', () => {
    const job = {
      id: 'job_1',
      type: 'copyright_check',
      status: 'running',
      createdAt: '2027-01-01T00:00:00.000Z',
      startedAt: '2027-01-01T00:00:01.000Z',
      cancelRequested: false,
      mode: null,
    };
    expect(
      visibleToolbarButtons(visibleDoc({ status: 'copyright_check', activeJob: job }), false),
    ).toContain('cancel_job');
  });

  it('PROJECT_ARCHIVED 보관 프로젝트는 행위 버튼을 숨긴다(03 FR-108)', () => {
    expect(visibleToolbarButtons(visibleDoc({ status: 'in_review' }), true)).toEqual([]);
  });
});

describe('11 7.1 버튼 활성: 서버 값 + 클라이언트 조건', () => {
  it('FR-152 서버가 막은 행위는 disabledReasons 문구를 그대로 보인다', () => {
    const state = toolbarButtonState(
      'approve',
      server(['edit'], {
        approve: {
          code: 'COPYRIGHT_BLOCKED',
          message: '저작권 차단 — 수정 후 재검사가 필요합니다',
        },
      }),
      client(),
    );
    expect(state).toEqual({ enabled: false, reason: '저작권 차단 — 수정 후 재검사가 필요합니다' });
  });

  it.each(['submit', 'reconfirm', 'approve'] as const)(
    'D-161 저장하지 않은 변경이 있으면 %s 비활성, 이유 "저장하지 않은 변경이 있습니다. 먼저 저장하세요"',
    (button) => {
      expect(toolbarButtonState(button, server(), client({ dirty: true }))).toEqual({
        enabled: false,
        reason: CLIENT_DISABLED_MESSAGES.DIRTY,
      });
    },
  );

  it('D-161 변경이 있어도 저장·AI 생성·수정 요청·취소는 막지 않는다', () => {
    for (const button of ['save', 'generate', 'request_changes', 'cancel_job'] as const) {
      expect(toolbarButtonState(button, server(), client({ dirty: true })).enabled).toBe(true);
    }
  });

  it('D-161 클라이언트 이유가 서버 이유보다 먼저다(11 7.1-2)', () => {
    const state = toolbarButtonState(
      'approve',
      server(['edit'], { approve: { code: 'DOCUMENT_BASIS_OUTDATED', message: '서버 이유' } }),
      client({ dirty: true }),
    );
    expect(state.reason).toBe(CLIENT_DISABLED_MESSAGES.DIRTY);
  });

  it('FR-152 요청 진행 중이면 모든 버튼 비활성(중복 요청 방지)', () => {
    for (const button of ['save', 'submit', 'cancel_job'] as const) {
      expect(toolbarButtonState(button, server(), client({ pending: true, dirty: true }))).toEqual({
        enabled: false,
        reason: CLIENT_DISABLED_MESSAGES.PENDING,
      });
    }
  });

  it('FR-152 SSE 뒤 재조회 중이면 승인만 비활성 "최신 상태를 불러오는 중입니다"', () => {
    expect(toolbarButtonState('approve', server(), client({ refetchPending: true })).reason).toBe(
      CLIENT_DISABLED_MESSAGES.REFETCH_PENDING,
    );
    expect(toolbarButtonState('submit', server(), client({ refetchPending: true })).enabled).toBe(
      true,
    );
  });

  it('FR-124 저장은 서버 edit 값을 따르고, 변경이 없으면 비활성', () => {
    expect(toolbarButtonState('save', server(), client({ dirty: true })).enabled).toBe(true);
    expect(toolbarButtonState('save', server(), client()).reason).toBe(
      CLIENT_DISABLED_MESSAGES.NO_CHANGES,
    );
    expect(
      toolbarButtonState(
        'save',
        server(['cancel_job'], {
          edit: { code: 'JOB_ALREADY_RUNNING', message: '진행 중인 작업이 있습니다' },
        }),
        client({ dirty: true }),
      ).reason,
    ).toBe('진행 중인 작업이 있습니다');
  });

  it('FR-124 원문 200,000자 초과·새 버전 도착이면 저장 비활성(11 8.4·9.6)', () => {
    expect(
      toolbarButtonState('save', server(), client({ dirty: true, overLimit: true })).reason,
    ).toBe(CLIENT_DISABLED_MESSAGES.OVER_LIMIT);
    expect(
      toolbarButtonState('save', server(), client({ dirty: true, remoteNewer: true })).reason,
    ).toBe(CLIENT_DISABLED_MESSAGES.REMOTE_NEWER);
  });

  it('AC-152-2 서버가 edit을 막거나 보관이면 편집 영역은 읽기 전용', () => {
    expect(isEditorReadOnly(server(['cancel_job']), false)).toBe(true);
    expect(isEditorReadOnly(server(), true)).toBe(true);
    expect(isEditorReadOnly(server(), false)).toBe(false);
  });
});

describe('FR-124 저장 안 한 변경·첫 편집 확인', () => {
  it('FR-124 줄바꿈만 다른 내용은 변경이 아니다', () => {
    expect(isDirty('a\r\nb', 'a\nb')).toBe(false);
    expect(isDirty('a\nb!', 'a\nb')).toBe(true);
  });

  it.each(['approved', 'in_review', 'blocked', 'stale'] as const)(
    'FR-124 %s 문서는 첫 저장 전 확인 모달을 1회 띄운다',
    (status) => {
      expect(needsFirstEditConfirm(status, false)).toBe(true);
      expect(needsFirstEditConfirm(status, true)).toBe(false);
    },
  );

  it('FR-124 draft 문서는 확인 없이 저장한다', () => {
    expect(needsFirstEditConfirm('draft', false)).toBe(false);
  });
});

describe('11 8.4 글자 수 표시', () => {
  it('FR-124 분량(줄바꿈 제외)과 원문(줄바꿈 포함 코드포인트)을 구분한다', () => {
    const status = lengthStatus('가나\n다😀');
    expect(status).toEqual({ chars: 4, codePoints: 5, level: 'normal' });
    expect(formatLengthLine(status)).toBe('4자(공백 포함·줄바꿈 제외) · 원문 5/200,000');
  });

  it('FR-124 180,000 초과 주황(warn), 200,000 초과 빨강(over)', () => {
    expect(lengthStatus('a'.repeat(180_000)).level).toBe('normal');
    expect(lengthStatus('a'.repeat(180_001)).level).toBe('warn');
    expect(lengthStatus('a'.repeat(200_001)).level).toBe('over');
  });

  it('FR-124 countCodePoints는 서로게이트 쌍을 1개로 센다', () => {
    expect(countCodePoints('😀a\n')).toBe(3);
    expect(countCodePoints('\ud83d')).toBe(1);
  });
});

describe('FR-152 목차(SectionOutline)', () => {
  const warnings = [
    { code: 'format_invalid', section: '주연', message: '주연 형식 오류' },
    { code: 'section_missing', section: '관계도', message: '관계도 섹션이 없습니다' },
  ];

  it('FR-152 H2만 목차로 잡고 섹션별 구조 경고를 붙인다(코드 블록 안 제외)', () => {
    const content = '# 제목\n## 주연\n### 한도윤\n```\n## 코드\n```\n## 조연 ##\n';
    const sections = outlineSections(content, warnings);
    expect(sections.map(({ title, line }) => [title, line])).toEqual([
      ['주연', 2],
      ['조연', 7],
    ]);
    expect(sections[0]?.warnings).toHaveLength(1);
    expect(unplacedWarnings(sections, warnings).map((w) => w.code)).toEqual(['section_missing']);
  });
});

describe('FR-124 임시 저장(11 9.6)', () => {
  const now = Date.parse('2027-01-01T05:05:10.000Z');
  const draft = {
    baseVersionId: 'v5',
    baseVersionNo: 5,
    content: '편집 중',
    savedAt: '2027-01-01T05:05:10.000Z',
  };

  it('FR-124 키는 nowrite:draft:doc:{pid}:{docType}', () => {
    expect(documentDraftKey('p1', 'characters')).toBe('nowrite:draft:doc:p1:characters');
  });

  it('FR-124 깨진 값·7일 지난 임시본은 없는 것으로 본다', () => {
    expect(parseDraft(JSON.stringify(draft), now)).toEqual(draft);
    expect(parseDraft('{', now)).toBeNull();
    expect(parseDraft(JSON.stringify({ content: 1 }), now)).toBeNull();
    expect(parseDraft(JSON.stringify(draft), now + 8 * 24 * 60 * 60 * 1000)).toBeNull();
    expect(parseDraft(null, now)).toBeNull();
  });

  it('FR-124 저장된 내용과 같은 임시본은 복원을 묻지 않는다', () => {
    expect(restorableDraft(draft, '편집 중')).toBeNull();
    expect(restorableDraft(draft, '다른 내용')).toEqual(draft);
  });

  it('FR-124 복원 질문: 기준 버전이 다르면 "v3 기준 임시본입니다(현재 v5)"를 덧붙인다', () => {
    expect(draftRestoreMessage(draft, { id: 'v5', versionNo: 5 })).toBe(
      '저장하지 않은 편집 내용이 있습니다(14:05 임시 저장). 복원할까요?',
    );
    expect(
      draftRestoreMessage(
        { ...draft, baseVersionId: 'v3', baseVersionNo: 3 },
        { id: 'v5', versionNo: 5 },
      ),
    ).toBe(
      '저장하지 않은 편집 내용이 있습니다(14:05 임시 저장). 복원할까요? v3 기준 임시본입니다(현재 v5)',
    );
  });
});

describe('FR-126 버전 패널 되돌리기 버튼(TD-05, D-734)', () => {
  it('PROJECT_ARCHIVED 보관 프로젝트는 되돌리기를 숨긴다', () => {
    expect(revertButtonState(server(), client(), true)).toBeNull();
  });

  it('D-161 FR-126 저장 안 한 변경이 있으면 되돌리기 비활성, 요청 중이 먼저다', () => {
    expect(revertButtonState(server(), client({ dirty: true }), false)).toEqual({
      enabled: false,
      reason: CLIENT_DISABLED_MESSAGES.DIRTY,
    });
    expect(revertButtonState(server(), client({ dirty: true, pending: true }), false)).toEqual({
      enabled: false,
      reason: CLIENT_DISABLED_MESSAGES.PENDING,
    });
  });

  it('FR-126 서버가 revert를 막으면 disabledReasons 문구, 허용하면 활성', () => {
    expect(
      revertButtonState(
        server(['edit'], { revert: { code: 'JOB_ALREADY_RUNNING', message: '검사 중입니다' } }),
        client(),
        false,
      ),
    ).toEqual({ enabled: false, reason: '검사 중입니다' });
    expect(revertButtonState(server(), client(), false)).toEqual({ enabled: true, reason: null });
  });
});
