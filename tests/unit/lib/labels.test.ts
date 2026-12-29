import {
  Archive,
  Ban,
  CircleCheck,
  CircleHelp,
  CircleX,
  Eye,
  FilePen,
  Loader,
  Lock,
  RefreshCcw,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  TriangleAlert,
} from 'lucide-react';
import { describe, expect, it } from 'vitest';

import {
  COPYRIGHT_VERDICTS,
  documentStatusEnum,
  episodeStatusEnum,
  planRevisionStatusEnum,
} from '@/db/schema/enums';
import {
  DERIVED_VERDICTS,
  DERIVED_VERDICT_LABELS,
  DOCUMENT_STATUSES,
  DOCUMENT_STATUS_LABELS,
  EPISODE_STATUSES,
  EPISODE_STATUS_LABELS,
  PLAN_REVISION_STATUSES,
  PLAN_REVISION_STATUS_LABELS,
  UNKNOWN_LABEL,
  derivedVerdictLabel,
  documentStatusLabel,
  episodeStatusLabel,
  planRevisionStatusLabel,
} from '@/lib/ui/labels';
import type { StatusLabel } from '@/lib/ui/labels';

const ALL_TABLES: Record<string, StatusLabel>[] = [
  DOCUMENT_STATUS_LABELS,
  EPISODE_STATUS_LABELS,
  PLAN_REVISION_STATUS_LABELS,
  DERIVED_VERDICT_LABELS,
];

describe('labels', () => {
  it('T-009 FR-150 문서 상태 6개 → 11 6.1 라벨·색·아이콘', () => {
    expect(Object.keys(DOCUMENT_STATUS_LABELS)).toEqual([...DOCUMENT_STATUSES]);
    expect(DOCUMENT_STATUSES.map((code) => documentStatusLabel(code).label)).toEqual([
      '초안',
      '저작권 검토 중',
      '검토 대기',
      '승인됨',
      '차단됨',
      '재검토 필요',
    ]);
    expect(documentStatusLabel('draft')).toEqual({
      label: '초안',
      className: 'bg-slate-100 text-slate-700',
      icon: FilePen,
    });
    expect(documentStatusLabel('copyright_check').icon).toBe(Loader);
    expect(documentStatusLabel('in_review').icon).toBe(Eye);
    expect(documentStatusLabel('approved').icon).toBe(CircleCheck);
    expect(documentStatusLabel('blocked').className).toBe('bg-red-100 text-red-800');
    expect(documentStatusLabel('blocked').icon).toBe(Ban);
    expect(documentStatusLabel('stale').className).toBe('bg-orange-100 text-orange-900');
    expect(documentStatusLabel('stale').icon).toBe(RefreshCcw);
  });

  it('T-009 FR-201 회차 상태 10개 → 11 6.2 라벨, discarded만 취소선', () => {
    expect(Object.keys(EPISODE_STATUS_LABELS)).toEqual([...EPISODE_STATUSES]);
    expect(EPISODE_STATUSES.map((code) => episodeStatusLabel(code).label)).toEqual([
      '대기',
      '비트 작성 중',
      '본문 생성 대기',
      '본문 생성 중',
      '자동 검사 중',
      '검토 대기',
      '재검사 필요',
      '차단됨',
      '확정',
      '폐기',
    ]);
    expect(episodeStatusLabel('beats_approved').className).toBe('bg-sky-100 text-sky-800');
    expect(episodeStatusLabel('generating').className).toBe(
      documentStatusLabel('copyright_check').className,
    );
    expect(episodeStatusLabel('locked').icon).toBe(Lock);
    expect(episodeStatusLabel('discarded')).toEqual({
      label: '폐기',
      className: 'bg-slate-100 text-slate-700',
      icon: Archive,
      strike: true,
    });
    expect(EPISODE_STATUSES.filter((code) => episodeStatusLabel(code).strike)).toEqual([
      'discarded',
    ]);
  });

  it('T-009 회차 조정 상태 5개·파생 판정 5개 → 11 6.2·6.3 라벨·아이콘', () => {
    expect(Object.keys(PLAN_REVISION_STATUS_LABELS)).toEqual([...PLAN_REVISION_STATUSES]);
    expect(PLAN_REVISION_STATUSES.map((code) => planRevisionStatusLabel(code).label)).toEqual([
      '작성 중',
      '승인 대기',
      '승인됨',
      '거절됨',
      '실패',
    ]);
    expect(planRevisionStatusLabel('rejected').icon).toBe(CircleX);
    expect(planRevisionStatusLabel('failed').icon).toBe(TriangleAlert);

    expect(Object.keys(DERIVED_VERDICT_LABELS)).toEqual([...DERIVED_VERDICTS]);
    expect(DERIVED_VERDICTS.map((code) => derivedVerdictLabel(code).label)).toEqual([
      '미검사',
      '검사 중',
      '통과',
      '경고',
      '차단',
    ]);
    expect(derivedVerdictLabel('pass').icon).toBe(ShieldCheck);
    expect(derivedVerdictLabel('warn').icon).toBe(ShieldAlert);
    expect(derivedVerdictLabel('block').icon).toBe(ShieldX);
  });

  it("T-009 모르는 코드 → '알 수 없음', 원본 코드값 미노출", () => {
    expect(UNKNOWN_LABEL).toEqual({
      label: '알 수 없음',
      className: 'bg-slate-100 text-slate-700',
      icon: CircleHelp,
    });
    expect(documentStatusLabel('archived_v2')).toBe(UNKNOWN_LABEL);
    expect(episodeStatusLabel('')).toBe(UNKNOWN_LABEL);
    expect(planRevisionStatusLabel('toString')).toBe(UNKNOWN_LABEL);
    expect(derivedVerdictLabel('__proto__')).toBe(UNKNOWN_LABEL);
    expect(episodeStatusLabel('archived_v2').label).not.toContain('archived_v2');
  });

  it('T-009 모든 라벨 className → bg-*·text-* 두 토큰, 아이콘 있음', () => {
    for (const label of [...ALL_TABLES.flatMap((table) => Object.values(table)), UNKNOWN_LABEL]) {
      expect(label.className).toMatch(/^bg-[a-z]+-\d+ text-[a-z]+-\d+$/);
      expect(label.label).not.toBe('');
      expect(label.icon).toBeDefined();
    }
  });

  it('T-101 labels 문서·회차·조정 상태 키는 pgEnum 값과 같다(D-353)', () => {
    expect(DOCUMENT_STATUSES).toEqual(documentStatusEnum.enumValues);
    expect(EPISODE_STATUSES).toEqual(episodeStatusEnum.enumValues);
    expect(PLAN_REVISION_STATUSES).toEqual(planRevisionStatusEnum.enumValues);
    expect(Object.keys(DOCUMENT_STATUS_LABELS)).toEqual(documentStatusEnum.enumValues);
    expect(Object.keys(EPISODE_STATUS_LABELS)).toEqual(episodeStatusEnum.enumValues);
    expect(Object.keys(PLAN_REVISION_STATUS_LABELS)).toEqual(planRevisionStatusEnum.enumValues);
  });

  it('T-101 labels 파생 판정은 copyright_verdict 값을 모두 포함한다', () => {
    expect(DERIVED_VERDICTS).toEqual(expect.arrayContaining([...COPYRIGHT_VERDICTS]));
    expect(Object.keys(DERIVED_VERDICT_LABELS)).toEqual([...DERIVED_VERDICTS]);
  });
});
