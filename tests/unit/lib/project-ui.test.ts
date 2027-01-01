// 프로젝트 목록 표시 규칙(11 1.2 상대 시간·5.1 게이트 라벨·6.7 장르 라벨, D-163).
import { describe, expect, it } from 'vitest';

import { GATE_LABELS, genreTemplateLabel } from '@/lib/ui/project-labels';
import { formatRelativeTime } from '@/lib/ui/relative-time';

const NOW = Date.parse('2026-12-28T05:05:00.000Z'); // KST 14:05

describe('formatRelativeTime(D-163)', () => {
  it('D-163 60초 미만 "방금 전", 60분 미만 "n분 전", 24시간 미만 "n시간 전"', () => {
    expect(formatRelativeTime('2026-12-28T05:04:30.000Z', NOW)).toBe('방금 전');
    expect(formatRelativeTime('2026-12-28T05:02:00.000Z', NOW)).toBe('3분 전');
    expect(formatRelativeTime('2026-12-28T02:05:00.000Z', NOW)).toBe('3시간 전');
  });

  it('D-163 24시간 이상은 KST 절대 시간, 미래 시각은 "방금 전"', () => {
    expect(formatRelativeTime('2026-12-26T12:10:00.000Z', NOW)).toBe('2026-12-26 21:10');
    expect(formatRelativeTime('2026-12-28T06:00:00.000Z', NOW)).toBe('방금 전');
  });
});

describe('프로젝트 라벨(11 5.1·6.7)', () => {
  it('AC-104-3 게이트 라벨 문구', () => {
    expect(GATE_LABELS.writable.text).toBe('집필 가능');
    expect(GATE_LABELS.planning.text).toBe('기획 중');
    expect(GATE_LABELS.paused.text).toBe('집필 일시 정지');
  });

  it('11 6.7 장르 라벨, 모르는 코드는 그대로', () => {
    expect(genreTemplateLabel('romance_fantasy')).toBe('로맨스판타지');
    expect(genreTemplateLabel('wuxia')).toBe('무협');
    expect(genreTemplateLabel('x')).toBe('x');
  });
});
