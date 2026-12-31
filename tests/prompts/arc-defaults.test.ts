import { describe, expect, it } from 'vitest';

import { GENRE_TEMPLATES } from '@/db/schema/enums';
import { arcDefaultsFor, getGenreTemplate, PromptTemplateError } from '@/server/llm';

const ranges = (id: (typeof GENRE_TEMPLATES)[number], total: number): string[] =>
  arcDefaultsFor(getGenreTemplate(id), total).map((r) => `${String(r.from)}-${String(r.to)}`);

const custom = (...percents: number[]) => ({
  arcDefaults: percents.map((percent, i) => ({
    name: `A${String(i + 1)}`,
    percent,
    goal: `g${String(i + 1)}`,
  })),
});

describe('arcDefaultsFor(10 8.2, D-149)', () => {
  it('10 8.2: 무협 T=120 → 1-18, 19-54, 55-96, 97-120', () => {
    expect(ranges('wuxia', 120)).toEqual(['1-18', '19-54', '55-96', '97-120']);
  });

  it('10 8.2: 이름·목표는 arcDefaults 순서를 따른다', () => {
    const wuxia = getGenreTemplate('wuxia');
    const result = arcDefaultsFor(wuxia, 120);
    expect(result.map((r) => r.name)).toEqual(wuxia.arcDefaults.map((a) => a.name));
    expect(result.map((r) => r.goal)).toEqual(wuxia.arcDefaults.map((a) => a.goal));
  });

  it('10 8.2: 반올림은 0.5 올림이다', () => {
    // 15% × 10 = 1.5 → 2, 45% × 10 = 4.5 → 5, 80% × 10 = 8
    expect(arcDefaultsFor(custom(15, 30, 35, 20), 10).map((r) => r.to)).toEqual([2, 5, 8, 10]);
  });

  it('10 8.2: T < k이면 앞의 T개 아크만 각 1화씩 쓴다', () => {
    expect(ranges('modern_fantasy', 3)).toEqual(['1-1', '2-2', '3-3']);
    expect(ranges('wuxia', 1)).toEqual(['1-1']);
    expect(arcDefaultsFor(getGenreTemplate('modern_fantasy'), 3).map((r) => r.name)).toEqual(
      getGenreTemplate('modern_fantasy')
        .arcDefaults.slice(0, 3)
        .map((a) => a.name),
    );
  });

  it('10 8.2: T = k이면 아크마다 1화씩이다', () => {
    expect(ranges('modern_fantasy', 5)).toEqual(['1-1', '2-2', '3-3', '4-4', '5-5']);
    expect(ranges('wuxia', 4)).toEqual(['1-1', '2-2', '3-3', '4-4']);
  });

  it('10 8.2: 4장르 × 여러 T에서 빈틈·겹침 없이 1화부터 T화까지 이어진다', () => {
    for (const id of GENRE_TEMPLATES) {
      for (const total of [1, 2, 3, 4, 5, 6, 7, 10, 25, 50, 99, 100, 120, 300, 1000]) {
        const result = arcDefaultsFor(getGenreTemplate(id), total);
        expect(result[0]?.from).toBe(1);
        expect(result.at(-1)?.to).toBe(total);
        result.forEach((r, i) => {
          expect(r.to).toBeGreaterThanOrEqual(r.from);
          if (i > 0) expect(r.from).toBe((result[i - 1]?.to ?? 0) + 1);
        });
      }
    }
  });

  it('D-596: 앞 아크 누적이 커도 뒤 아크가 비지 않는다', () => {
    expect(
      arcDefaultsFor(custom(5, 5, 85, 5), 5).map((r) => `${String(r.from)}-${String(r.to)}`),
    ).toEqual(['1-1', '2-2', '3-4', '5-5']);
  });

  it('총 회차가 1 미만이거나 정수가 아니면, percent 합이 100이 아니면 INTERNAL', () => {
    expect(() => ranges('wuxia', 0)).toThrow(PromptTemplateError);
    expect(() => ranges('wuxia', 2.5)).toThrow(PromptTemplateError);
    expect(() => arcDefaultsFor(custom(30, 30, 30), 10)).toThrow(PromptTemplateError);
  });
});
