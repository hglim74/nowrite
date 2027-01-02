// 프로젝트 설정 시트 순수 상태(11 5.3.1, 03 FR-106·107). 바뀐 필드만 보내기·확인 모달 조건·총 회차 입력 가능 여부를 본다.
import { describe, expect, it } from 'vitest';

import {
  changesInputSettings,
  hasChanges,
  needsBriefStaleConfirm,
  serverFieldErrors,
  settingsPatchOf,
  settingsValuesOf,
  totalEpisodesEditable,
} from '@/components/project/settings-state';
import type { ProjectData } from '@/hooks/use-project';
import type { BoardDocument } from '@/lib/ui/board';
import { DOCUMENT_TYPE_CODES } from '@/lib/ui/version-labels';

const doc = (type: BoardDocument['type'], patch: Partial<BoardDocument> = {}): BoardDocument => ({
  id: `00000000-0000-4000-8000-00000000000${String(DOCUMENT_TYPE_CODES.indexOf(type))}`,
  type,
  status: 'draft',
  currentVersionNo: null,
  approvedVersionNo: null,
  verdict: 'unchecked',
  stale: null,
  activeJob: null,
  dependencies: [],
  structureWarningCount: 0,
  nextAction: 'generate',
  updatedAt: '2027-01-01T00:00:00.000Z',
  ...patch,
});

const project = (patch: Partial<ProjectData> = {}): ProjectData => ({
  id: '11111111-1111-4111-8111-111111111111',
  title: '귀환한 검성의 복수',
  genreTemplate: 'wuxia',
  keywords: ['복수', '회귀'],
  totalEpisodes: 100,
  charsPerEpisode: { min: 5500, max: 6500 },
  lengthTolerance: 3,
  allowedCharRange: { min: 5335, max: 6695 },
  forbiddenElements: [],
  ideaMemo: '',
  settingsRev: 3,
  archivedAt: null,
  lockedCount: 0,
  activePlanRevision: null,
  storyState: { asOfEpisode: 0, pendingFor: null, failed: null },
  inputFilter: {
    verdict: null,
    jobStatus: null,
    findingCount: 0,
    reportId: null,
    dismissed: false,
    firstFinding: null,
  },
  usage: { monthUsd: 0, totalUsd: 0 },
  activeJobCount: 0,
  writingGate: { open: false, blockingDocuments: [] },
  documents: DOCUMENT_TYPE_CODES.map((type) => doc(type)),
  createdAt: '2027-01-01T00:00:00.000Z',
  updatedAt: '2027-01-01T00:00:00.000Z',
  ...patch,
});

describe('P-04 바뀐 필드만(03 FR-106, D-109)', () => {
  it('FR-106 변경 없음 → baseSettingsRev만, 저장 비활성', () => {
    const p = project();
    const patch = settingsPatchOf(p, settingsValuesOf(p));
    expect(patch).toEqual({ baseSettingsRev: 3 });
    expect(hasChanges(patch)).toBe(false);
  });

  it('FR-106 제목·분량만 바뀌면 ① 입력 설정 변경 아님, 쉼표 숫자는 정수로', () => {
    const p = project();
    const patch = settingsPatchOf(p, {
      ...settingsValuesOf(p),
      title: '새 제목',
      charsMax: '7,000',
    });
    expect(patch).toEqual({
      baseSettingsRev: 3,
      title: '새 제목',
      charsPerEpisode: { min: 5500, max: 7000 },
    });
    expect(changesInputSettings(patch)).toBe(false);
  });

  it('FR-106 키워드 순서만 바뀌어도 변경, ① approved면 확인 모달', () => {
    const p = project({
      documents: DOCUMENT_TYPE_CODES.map((type) =>
        type === 'project_brief'
          ? doc(type, { status: 'approved', currentVersionNo: 1 })
          : doc(type),
      ),
    });
    const patch = settingsPatchOf(p, { ...settingsValuesOf(p), keywords: ['회귀', '복수'] });
    expect(patch.keywords).toEqual(['회귀', '복수']);
    expect(changesInputSettings(patch)).toBe(true);
    expect(needsBriefStaleConfirm(p, patch)).toBe(true);
    expect(needsBriefStaleConfirm(project(), patch)).toBe(false);
  });
});

describe('총 회차 입력 가능(03 FR-107)', () => {
  it('FR-107 ④⑤ 버전·활성 작업 없음 → 가능, ④ 버전 있음 → 불가', () => {
    expect(totalEpisodesEditable(project())).toBe(true);
    const written = project({
      documents: DOCUMENT_TYPE_CODES.map((type) =>
        type === 'arc_structure' ? doc(type, { currentVersionNo: 1 }) : doc(type),
      ),
    });
    expect(totalEpisodesEditable(written)).toBe(false);
  });
});

describe('서버 필드 오류(08 1.5)', () => {
  it('FR-106 details.fields → 화면 필드 키, 배열 색인 제거, 첫 문구만', () => {
    expect(
      serverFieldErrors({
        fields: [
          { field: 'keywords[0]', message: '키워드 오류' },
          { field: 'keywords[1]', message: '두 번째' },
          { field: 'charsPerEpisode.max', message: '최대 분량 오류' },
          { nope: true },
        ],
      }),
    ).toEqual({ keywords: '키워드 오류', 'charsPerEpisode.max': '최대 분량 오류' });
    expect(serverFieldErrors(undefined)).toEqual({});
  });
});
