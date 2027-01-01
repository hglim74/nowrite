// diff 진입점의 좌우 버전(05 FR-373)과 diff 머리글 라벨(05 FR-372, 11 6.6·6.8).
import { describe, expect, it } from 'vitest';

import {
  DOCUMENT_TYPES,
  DOCUMENT_VERSION_SOURCES,
  EPISODE_VERSION_SOURCES,
} from '@/db/schema/enums';
import {
  approvedComparePair,
  documentDiffHref,
  formatCompareParam,
  parseCompareParam,
  previousVersionPair,
  selectedVersionsPair,
  staleDiffTarget,
} from '@/lib/diff-entry';
import {
  DOCUMENT_TYPE_CODES,
  formatVersionHeader,
  staleSourceMessage,
  versionSourceLabel,
} from '@/lib/ui/version-labels';

const V2 = '01890000-0000-7000-8000-000000000002';
const V4 = '01890000-0000-7000-8000-000000000004';
const V5 = '01890000-0000-7000-8000-000000000005';
const V6 = '01890000-0000-7000-8000-000000000006';

describe('lib/diff-entry 진입점(FR-373)', () => {
  it('AC-373-1: ③ stale(source ②, ③ basis의 ② = v2, ② 현재 승인 = v4) → "무엇이 바뀌었나" = ② v2 ↔ v4', () => {
    const target = staleDiffTarget(
      {
        staleReason: 'upstream_changed',
        staleSourceDocumentType: 'worldbuilding',
        basis: { project_settings_rev: 1, project_brief: V5, worldbuilding: V2 },
      },
      V4,
    );
    expect(target).toEqual({ docType: 'worldbuilding', leftVersionId: V2, rightVersionId: V4 });
  });

  it('FR-373: upstream_changed가 아니거나 basis에 기록이 없거나 승인본이 없으면 stale 진입점 없음', () => {
    const doc = {
      staleReason: 'upstream_changed',
      staleSourceDocumentType: 'worldbuilding',
      basis: { worldbuilding: V2 },
    };
    expect(staleDiffTarget({ ...doc, staleReason: 'project_settings' }, V4)).toBeNull();
    expect(staleDiffTarget({ ...doc, basis: { project_brief: V2 } }, V4)).toBeNull();
    expect(staleDiffTarget({ ...doc, basis: null }, V4)).toBeNull();
    expect(staleDiffTarget(doc, null)).toBeNull();
  });

  it('AC-373-2: ④ v6이 AI 수정 결과 → "변경 보기" = v5 ↔ v6, v1이면 진입점 없음', () => {
    const versions = [
      { id: V5, versionNo: 5 },
      { id: V6, versionNo: 6 },
    ];
    expect(previousVersionPair(versions, { id: V6, versionNo: 6 })).toEqual({
      leftVersionId: V5,
      rightVersionId: V6,
    });
    expect(previousVersionPair(versions, { id: V2, versionNo: 1 })).toBeNull();
  });

  it('FR-373: "승인본과 비교"는 현재 버전 ≠ 승인본일 때만 승인본 ↔ 현재', () => {
    expect(approvedComparePair({ currentVersionId: V6, approvedVersionId: V4 })).toEqual({
      leftVersionId: V4,
      rightVersionId: V6,
    });
    expect(approvedComparePair({ currentVersionId: V4, approvedVersionId: V4 })).toBeNull();
    expect(approvedComparePair({ currentVersionId: V4, approvedVersionId: null })).toBeNull();
  });

  it('FR-371: 버전 탭 "비교"는 서로 다른 두 버전일 때만 쌍을 만든다(같으면 비교 버튼 비활성)', () => {
    expect(selectedVersionsPair([V5, V2])).toEqual({ leftVersionId: V5, rightVersionId: V2 });
    expect(selectedVersionsPair([V5, V5])).toBeNull();
    expect(selectedVersionsPair([V5])).toBeNull();
  });

  it('FR-373: ?compare=<left>,<right> 왕복, 형식 오류는 null', () => {
    const pair = { leftVersionId: V2, rightVersionId: V4 };
    expect(parseCompareParam(formatCompareParam(pair))).toEqual(pair);
    expect(parseCompareParam(`${V2.toUpperCase()}, ${V4}`)).toEqual(pair);
    expect(parseCompareParam(V2)).toBeNull();
    expect(parseCompareParam(`${V2},not-a-uuid`)).toBeNull();
    expect(parseCompareParam(`${V2},${V4},${V5}`)).toBeNull();
    expect(parseCompareParam(undefined)).toBeNull();
    expect(documentDiffHref('p1', 'worldbuilding', pair)).toBe(
      `/projects/p1/documents/worldbuilding?compare=${encodeURIComponent(`${V2},${V4}`)}`,
    );
  });
});

describe('lib/ui/version-labels(FR-372, 11 6.6)', () => {
  it('FR-372: 머리글 "v2 · AI 생성 · 2026-12-20 14:03 · 5,812자"(KST)', () => {
    expect(
      formatVersionHeader({
        versionNo: 2,
        source: 'ai_generate',
        createdAt: '2026-12-20T05:03:00.000Z',
        charCount: 5_812,
      }),
    ).toBe('v2 · AI 생성 · 2026-12-20 14:03 · 5,812자');
  });

  it('11 6.6: 출처 라벨은 모든 pgEnum 값을 덮고, 되돌리기는 원본 번호를 붙인다', () => {
    for (const source of new Set([...DOCUMENT_VERSION_SOURCES, ...EPISODE_VERSION_SOURCES])) {
      expect(versionSourceLabel(source)).not.toBe('알 수 없음');
    }
    expect(versionSourceLabel('revert', { revertedFromVersionNo: 3 })).toBe('되돌리기(v3)');
    expect(versionSourceLabel('toString')).toBe('알 수 없음');
  });

  it('11 6.8 FR-141: 문서 코드 목록 = pgEnum, stale 안내 문구의 조사', () => {
    expect([...DOCUMENT_TYPE_CODES]).toEqual([...DOCUMENT_TYPES]);
    expect(staleSourceMessage('worldbuilding')).toBe(
      '②(세계관 설정)이 새 내용으로 승인되어 이 문서를 다시 확인해야 합니다.',
    );
    expect(staleSourceMessage('style_guide')).toBe(
      '⑥(문체 가이드)가 새 내용으로 승인되어 이 문서를 다시 확인해야 합니다.',
    );
  });
});
