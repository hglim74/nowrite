// 승인 영향 미리보기(03 FR-130 approvalImpact, 02 3.2)와 G-BASIS details.outdated(08 3.3 D-10).
import { describe, expect, it } from 'vitest';

import { DOCUMENT_TYPES, type DocumentStatus, type DocumentType } from '@/db/schema/enums';
import { computeApprovalImpact } from '@/server/domain/document/approval-impact';
import { type DocumentStatusMap, outdatedBasis } from '@/server/domain/document/dependencies';

const statusMap = (statuses: Partial<Record<DocumentType, DocumentStatus>>): DocumentStatusMap =>
  Object.fromEntries(
    DOCUMENT_TYPES.map((type) => {
      const status = statuses[type] ?? 'approved';
      return [
        type,
        {
          status,
          approvedVersionId: status === 'approved' || status === 'stale' ? `${type}-v1` : null,
        },
      ];
    }),
  ) as unknown as DocumentStatusMap;

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

describe('computeApprovalImpact(FR-130 승인 영향 미리보기)', () => {
  it('FR-130 TD-11 첫 승인(직전 해시 null) → propagates false, staleDocuments []', () => {
    const impact = computeApprovalImpact(
      { type: 'worldbuilding', approvedContentHash: null },
      HASH_A,
      statusMap({ worldbuilding: 'in_review' }),
    );
    expect(impact).toEqual({ propagates: false, staleDocuments: [], resetEpisode: null });
  });

  it('AC-140-1 ② 새 내용 → propagates true, 승인된 ③④⑤⑥만 staleDocuments(위상 순서)', () => {
    const impact = computeApprovalImpact(
      { type: 'worldbuilding', approvedContentHash: HASH_A },
      HASH_B,
      statusMap({ worldbuilding: 'in_review' }),
    );
    expect(impact).toEqual({
      propagates: true,
      staleDocuments: ['characters', 'arc_structure', 'episode_outline', 'style_guide'],
      resetEpisode: null,
    });
  });

  it('AC-140-2 같은 해시(승인본으로 되돌림) → propagates false', () => {
    const impact = computeApprovalImpact(
      { type: 'project_brief', approvedContentHash: HASH_A },
      HASH_A,
      statusMap({ project_brief: 'in_review' }),
    );
    expect(impact.propagates).toBe(false);
    expect(impact.staleDocuments).toEqual([]);
  });

  it('AC-140-3·AC-140-5 이미 stale·비승인 하위는 staleDocuments에 넣지 않는다', () => {
    const impact = computeApprovalImpact(
      { type: 'worldbuilding', approvedContentHash: HASH_A },
      HASH_B,
      statusMap({ worldbuilding: 'in_review', characters: 'in_review', episode_outline: 'stale' }),
    );
    expect(impact.staleDocuments).toEqual(['arc_structure', 'style_guide']);
  });

  it('현재 버전이 없으면 영향 없음', () => {
    expect(
      computeApprovalImpact(
        { type: 'project_brief', approvedContentHash: null },
        null,
        statusMap({ project_brief: 'draft' }),
      ),
    ).toEqual({ propagates: false, staleDocuments: [], resetEpisode: null });
  });
});

describe('outdatedBasis(G-BASIS DOCUMENT_BASIS_OUTDATED details.outdated)', () => {
  it('DOCUMENT_BASIS_OUTDATED ③ basis의 ②가 옛 버전이면 그 의존 한 행', () => {
    expect(
      outdatedBasis(
        'characters',
        { project_brief: 'project_brief-v1', worldbuilding: 'worldbuilding-v0' },
        statusMap({}),
        1,
      ),
    ).toEqual([
      {
        type: 'worldbuilding',
        basisVersionId: 'worldbuilding-v0',
        currentApprovedVersionId: 'worldbuilding-v1',
      },
    ]);
  });

  it('DOCUMENT_BASIS_OUTDATED basis 누락은 basisVersionId null, 최신이면 빈 배열', () => {
    expect(outdatedBasis('worldbuilding', null, statusMap({}), 1)).toEqual([
      { type: 'project_brief', basisVersionId: null, currentApprovedVersionId: 'project_brief-v1' },
    ]);
    expect(
      outdatedBasis('worldbuilding', { project_brief: 'project_brief-v1' }, statusMap({}), 1),
    ).toEqual([]);
  });

  it('DOCUMENT_BASIS_OUTDATED ①은 설정 리비전 행(basisSettingsRev·currentSettingsRev)', () => {
    expect(outdatedBasis('project_brief', { project_settings_rev: 2 }, statusMap({}), 3)).toEqual([
      { type: 'project_brief', basisSettingsRev: 2, currentSettingsRev: 3 },
    ]);
    expect(outdatedBasis('project_brief', { project_settings_rev: 3 }, statusMap({}), 3)).toEqual(
      [],
    );
  });
});
