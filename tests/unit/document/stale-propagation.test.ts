import { describe, expect, it } from 'vitest';

import {
  DOCUMENT_STATUSES,
  DOCUMENT_TYPES,
  type DocumentStatus,
  type DocumentType,
  EPISODE_STATUSES,
} from '@/db/schema/enums';
import {
  computeSettingsChangeTargets,
  computeStaleTargets,
  type DocumentStatusMap,
  EPISODE_STATUSES_RESET_ON_DOCUMENT_CHANGE,
  selectEpisodesToReset,
  shouldPropagateStale,
  type StaleTarget,
} from '@/server/domain/document/dependencies';

// 지정하지 않은 문서는 approved·승인 버전 `<type>-v1`. 그 밖의 상태는 승인 버전 없음.
const statusMap = (
  statuses: Partial<Record<DocumentType, DocumentStatus>> = {},
): DocumentStatusMap =>
  Object.fromEntries(
    DOCUMENT_TYPES.map((type) => {
      const status = statuses[type] ?? 'approved';
      return [type, { status, approvedVersionId: status === 'approved' ? `${type}-v1` : null }];
    }),
  ) as unknown as DocumentStatusMap;

const changed = { previousHash: 'hash-old', nextHash: 'hash-new' };

const transitions = (...types: DocumentType[]): StaleTarget[] =>
  types.map((type) => ({ type, action: 'transition' }));

describe('stale 전파 시점(14 4.2, 02 3.2-1, FR-140)', () => {
  it('FR-140 직전 해시가 있고 새 해시와 다르면 전파한다', () => {
    expect(shouldPropagateStale('a', 'b')).toBe(true);
  });

  it('14 4.2 AC-140-2 해시가 같은 재승인은 대상 0개', () => {
    expect(shouldPropagateStale('a', 'a')).toBe(false);
    expect(
      computeStaleTargets('project_brief', statusMap(), { previousHash: 'a', nextHash: 'a' }),
    ).toEqual([]);
  });

  it('FR-140 첫 승인(직전 해시 null)은 전파하지 않는다', () => {
    expect(shouldPropagateStale(null, 'a')).toBe(false);
    expect(
      computeStaleTargets('worldbuilding', statusMap(), { previousHash: null, nextHash: 'a' }),
    ).toEqual([]);
  });
});

describe('stale 전파 대상(14 4.2, 02 3.1·3.2-2, D-34)', () => {
  // 02 3.1 전이적 하위 그대로(위상 순서)
  const expected: Record<DocumentType, DocumentType[]> = {
    project_brief: [
      'worldbuilding',
      'characters',
      'arc_structure',
      'episode_outline',
      'style_guide',
    ],
    worldbuilding: ['characters', 'arc_structure', 'episode_outline', 'style_guide'],
    characters: ['arc_structure', 'episode_outline', 'style_guide'],
    arc_structure: ['episode_outline'],
    episode_outline: [],
    style_guide: [],
  };

  it.each(DOCUMENT_TYPES)(
    'D-34 6종 approved에서 %s 변경 → 전이적 하위 전부 transition',
    (source) => {
      expect(computeStaleTargets(source, statusMap(), changed)).toEqual(
        transitions(...expected[source]),
      );
    },
  );

  it.each([
    ['worldbuilding', ['characters', 'arc_structure', 'episode_outline', 'style_guide']],
    ['characters', ['arc_structure', 'episode_outline', 'style_guide']],
    ['style_guide', []],
  ] as const)('14 4.2 D-34 표 예시: %s 변경 → %j', (source, types) => {
    expect(computeStaleTargets(source, statusMap(), changed)).toEqual(transitions(...types));
  });

  it('D-615 stale 하위는 사유와 무관하게 update_source, 비승인과 섞여도 위상 순서', () => {
    expect(
      computeStaleTargets(
        'project_brief',
        statusMap({ worldbuilding: 'stale', characters: 'draft', style_guide: 'stale' }),
        changed,
      ),
    ).toEqual([
      { type: 'worldbuilding', action: 'update_source' },
      { type: 'arc_structure', action: 'transition' },
      { type: 'episode_outline', action: 'transition' },
      { type: 'style_guide', action: 'update_source' },
    ]);
  });

  it('AC-140-1 ② 변경 → ③④⑤⑥ transition, ①은 대상 아님', () => {
    const targets = computeStaleTargets('worldbuilding', statusMap(), changed);
    expect(targets).toEqual(
      transitions('characters', 'arc_structure', 'episode_outline', 'style_guide'),
    );
    expect(targets.map((t) => t.type)).not.toContain('project_brief');
  });

  it('EC-DOC-04 ③ 변경은 상위 ①②로 전파하지 않는다', () => {
    const types = computeStaleTargets('characters', statusMap(), changed).map((t) => t.type);
    expect(types).not.toContain('project_brief');
    expect(types).not.toContain('worldbuilding');
  });

  it('AC-140-3 ② 재승인 시 이미 stale인 ⑤는 update_source', () => {
    expect(
      computeStaleTargets('worldbuilding', statusMap({ episode_outline: 'stale' }), changed),
    ).toEqual([
      { type: 'characters', action: 'transition' },
      { type: 'arc_structure', action: 'transition' },
      { type: 'episode_outline', action: 'update_source' },
      { type: 'style_guide', action: 'transition' },
    ]);
  });

  const notApproved = DOCUMENT_STATUSES.filter((s) => s !== 'approved' && s !== 'stale');

  it('D-34 전파 제외 상태는 draft·copyright_check·in_review·blocked', () => {
    expect(notApproved).toEqual(['draft', 'copyright_check', 'in_review', 'blocked']);
  });

  it.each(notApproved)('AC-140-5 D-34 비승인 하위(%s)는 대상에서 빠진다', (status) => {
    expect(
      computeStaleTargets('worldbuilding', statusMap({ characters: status }), changed),
    ).toEqual(transitions('arc_structure', 'episode_outline', 'style_guide'));
  });
});

describe('프로젝트 설정 변경 대상(14 4.2, D-42, D-614)', () => {
  it('D-42 D-48 ① approved면 ①만 대상(기획 메모 변경도 같은 함수)', () => {
    expect(computeSettingsChangeTargets(statusMap())).toEqual(['project_brief']);
  });

  it.each(DOCUMENT_STATUSES.filter((s) => s !== 'approved'))(
    'D-42 D-48 ① %s면 대상 없음',
    (status) => {
      expect(computeSettingsChangeTargets(statusMap({ project_brief: status }))).toEqual([]);
    },
  );
});

describe('회차 리셋 대상(14 4.2, 02 3.2-5, D-40)', () => {
  it('D-40 리셋 상태는 beats_approved·in_review·editing·blocked', () => {
    expect([...EPISODE_STATUSES_RESET_ON_DOCUMENT_CHANGE]).toEqual([
      'beats_approved',
      'in_review',
      'editing',
      'blocked',
    ]);
  });

  it('AC-140-4 D-40 10개 회차 상태 중 4개만 고르고 locked·pending·beats_draft는 제외', () => {
    const episodes = EPISODE_STATUSES.map((status, index) => ({ number: index + 1, status }));
    const selected = selectEpisodesToReset(episodes);
    expect(selected.map((e) => e.status)).toEqual([
      'beats_approved',
      'in_review',
      'editing',
      'blocked',
    ]);
    expect(selected.map((e) => e.status)).not.toContain('locked');
    expect(selected.map((e) => e.status)).not.toContain('pending');
    expect(selected.map((e) => e.status)).not.toContain('beats_draft');
    expect(selected[0]).toBe(episodes[2]);
  });

  it('D-615 selectEpisodesToReset는 입력 순서를 유지하고 원본 객체를 그대로 돌려준다', () => {
    const episodes = [
      { number: 7, status: 'blocked' as const },
      { number: 3, status: 'locked' as const },
      { number: 5, status: 'beats_approved' as const },
      { number: 9, status: 'pending' as const },
      { number: 4, status: 'editing' as const },
    ];
    const selected = selectEpisodesToReset(episodes);
    expect(selected.map((e) => e.number)).toEqual([7, 5, 4]);
    expect(selected[0]).toBe(episodes[0]);
    expect(selectEpisodesToReset([])).toEqual([]);
  });

  it('AC-140-4 12화 in_review → 리셋 대상', () => {
    expect(selectEpisodesToReset([{ number: 12, status: 'in_review' as const }])).toEqual([
      { number: 12, status: 'in_review' },
    ]);
  });
});
