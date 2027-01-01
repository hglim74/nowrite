// 검사 항목 레지스트리·적용 매트릭스·보고서 조립·무결성 해시(06 FR-401·FR-403·FR-470·FR-471, 07 9.5, T-207).
import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { canonicalJson } from '@/lib/canonical-json';
import { COPYRIGHT_ITEM_CODES } from '@/db/schema/enums';
import { CheckIncompleteError } from '@/server/domain/copyright/errors';
import { applicabilityOf, createCopyrightItemRegistry } from '@/server/domain/copyright/registry';
import {
  buildReport,
  type BuildReportInput,
  computeReportHash,
  truncateExcerpt,
} from '@/server/domain/copyright/report';
import type { CopyrightTarget, ItemOutcome } from '@/server/domain/copyright/types';

import {
  fakeCopyrightEngine,
  FakeCopyrightItem,
  fakeCopyrightItems,
  fakeFinding,
} from '../../../../helpers/fake-copyright';

const HASH = 'a'.repeat(64);
const T0 = new Date('2027-01-01T00:00:00.000Z');
const T1 = new Date('2027-01-01T00:00:05.000Z');

const target = (overrides: Partial<CopyrightTarget> = {}): CopyrightTarget => ({
  ownerId: '00000000-0000-7000-8000-000000000001',
  projectId: '00000000-0000-7000-8000-000000000002',
  targetType: 'document',
  targetId: '00000000-0000-7000-8000-000000000003',
  versionId: '00000000-0000-7000-8000-000000000004',
  versionNo: 2,
  subjectKind: 'worldbuilding',
  episodeNumber: null,
  text: '테스트 본문',
  contentHash: HASH,
  authorship: { createdBy: 'ai', source: 'ai_generate', revertedFrom: null },
  versionSource: 'ai_generate',
  inputFilterResult: null,
  properNounSeeds: null,
  genreTemplate: 'fantasy',
  genreTemplateVersion: 'fantasy@1',
  excludeSourceVersionIds: [],
  settingsSnapshot: {
    textWarnChars: 20,
    textBlockChars: 50,
    properNounMaxSearch: 30,
    searchCacheDays: 30,
    selfSimilarityMin: 50,
    llmChunkChars: 8000,
  },
  ...overrides,
});

const completed = (
  itemCode: ItemOutcome['itemCode'],
  findings = [] as ReturnType<typeof fakeFinding>[],
): ItemOutcome => ({
  itemCode,
  applicable: true,
  status: 'completed',
  startedAt: T0,
  completedAt: T1,
  output: { findings, summary: `${itemCode} 요약`, model: null },
});

const allCompleted = (): ItemOutcome[] => COPYRIGHT_ITEM_CODES.map((code) => completed(code));

const input = (
  items: ItemOutcome[],
  overrides: Partial<BuildReportInput> = {},
): BuildReportInput => {
  let n = 0;
  return {
    id: '00000000-0000-7000-8000-0000000000aa',
    target: target(),
    items,
    newFindingId: () => `00000000-0000-7000-8000-${String(++n).padStart(12, '0')}`,
    checkStartedAt: T0,
    checkCompletedAt: T1,
    engine: fakeCopyrightEngine(),
    corpusSnapshot: { documents: 0, episodes: 0, shingleRows: 0, indexedUntil: null },
    jobId: '00000000-0000-7000-8000-0000000000bb',
    disclaimerVersion: '2026-12-28',
    ...overrides,
  };
};

describe('createCopyrightItemRegistry(06 FR-401, D-187)', () => {
  it('6종을 COPYRIGHT_ITEM_CODES 순서로 정렬하고 코드로 찾는다', () => {
    const registry = createCopyrightItemRegistry(fakeCopyrightItems().reverse());
    expect(registry.items.map((item) => item.itemCode)).toEqual([...COPYRIGHT_ITEM_CODES]);
    expect(registry.get('quotation').itemCode).toBe('quotation');
  });

  it('항목이 빠지면 시작할 때 실패한다', () => {
    expect(() => createCopyrightItemRegistry(fakeCopyrightItems().slice(1))).toThrow(
      /검사 항목 누락: input_filter/,
    );
  });

  it('항목이 겹치면 시작할 때 실패한다', () => {
    const items = [...fakeCopyrightItems(), new FakeCopyrightItem('quotation')];
    expect(() => createCopyrightItemRegistry(items)).toThrow(/검사 항목 중복: quotation/);
  });

  it('FakeCopyrightItem은 정해 둔 발견 사항을 돌려주고 failWith면 reject한다', async () => {
    const ok = new FakeCopyrightItem('proper_noun', { findings: [fakeFinding('warn')] });
    const ctx = { now: () => T0 };
    await expect(ok.run(target(), ctx)).resolves.toMatchObject({ findings: [{ verdict: 'warn' }] });
    expect(ok.calls).toHaveLength(1);
    const bad = new FakeCopyrightItem('quotation', { failWith: new Error('boom') });
    await expect(bad.run(target(), ctx)).rejects.toThrow('boom');
  });
});

describe('applicabilityOf(06 FR-401 매트릭스)', () => {
  const applicable = (t: CopyrightTarget) =>
    Object.fromEntries(applicabilityOf(t).map((row) => [row.itemCode, row.applicable]));

  it('AC-401-1: ⑥ 문체 가이드는 plot_similarity만 비적용', () => {
    expect(applicable(target({ subjectKind: 'style_guide' }))).toEqual({
      input_filter: true,
      proper_noun: true,
      plot_similarity: false,
      text_similarity: true,
      quotation: true,
      trademark_person: true,
    });
  });

  it('AC-401-2: 사람이 편집한 버전(human_edit)은 input_filter 비적용', () => {
    const t = target({
      subjectKind: 'characters',
      versionSource: 'human_edit',
      authorship: { createdBy: 'human', source: 'human_edit', revertedFrom: null },
    });
    expect(applicable(t).input_filter).toBe(false);
  });

  it('AC-401-3: AI 생성 버전은 input_filter 적용', () => {
    expect(applicable(target()).input_filter).toBe(true);
  });

  it('회차 AI 재생성(ai_regenerate_beat)은 input_filter 적용, 6종 모두 적용', () => {
    const t = target({
      targetType: 'episode',
      subjectKind: 'episode',
      episodeNumber: 3,
      versionSource: 'ai_regenerate_beat',
    });
    expect(Object.values(applicable(t))).toEqual([true, true, true, true, true, true]);
  });

  it('프로젝트 입력은 input_filter만 적용', () => {
    const t = target({
      targetType: 'project_input',
      subjectKind: 'project_input',
      versionSource: null,
    });
    expect(applicable(t)).toEqual({
      input_filter: true,
      proper_noun: false,
      plot_similarity: false,
      text_similarity: false,
      quotation: false,
      trademark_person: false,
    });
  });
});

describe('buildReport(06 FR-470)', () => {
  it('AC-470-2: items 6개가 itemCode 순서로 고정되고 판정은 가장 심한 항목', () => {
    const items = allCompleted();
    items[3] = completed('text_similarity', [fakeFinding('warn')]);
    items[1] = completed('proper_noun', [fakeFinding('pass'), fakeFinding('block')]);
    const { report, findings } = buildReport(input([...items].reverse()));
    expect(report.items.map((item) => item.itemCode)).toEqual([...COPYRIGHT_ITEM_CODES]);
    expect(report.verdict).toBe('block');
    expect(report.items[1].verdict).toBe('block');
    expect(report.items[3].verdict).toBe('warn');
    expect([report.findingCountBlock, report.findingCountWarn, report.findingCountNote]).toEqual([
      1, 1, 1,
    ]);
    // ordinal은 항목 순서 안에서 항목이 낸 순서(proper_noun 2건 → text_similarity 1건)
    expect(findings.map((f) => [f.ordinal, f.itemCode, f.verdict])).toEqual([
      [0, 'proper_noun', 'pass'],
      [1, 'proper_noun', 'block'],
      [2, 'text_similarity', 'warn'],
    ]);
    expect(
      findings.every((f) => f.reportId === report.id && f.projectId === report.projectId),
    ).toBe(true);
  });

  it('AC-401-1: 비적용 항목은 applicable=false·verdict=null로 기록', () => {
    const items = allCompleted();
    items[2] = { itemCode: 'plot_similarity', applicable: false };
    const { report } = buildReport(
      input(items, { target: target({ subjectKind: 'style_guide' }) }),
    );
    expect(report.items[2]).toMatchObject({
      itemCode: 'plot_similarity',
      applicable: false,
      verdict: null,
    });
    expect(report.documentType).toBe('style_guide');
  });

  it('AC-460-4 CHECK_INCOMPLETE: 적용 항목이 실패하면 보고서를 만들지 않는다', () => {
    const items = allCompleted();
    items[4] = { itemCode: 'quotation', applicable: true, status: 'failed' };
    expect(() => buildReport(input(items))).toThrow(CheckIncompleteError);
  });

  it('AC-492-1: externalPlagiarism 기본값 not_checked는 판정에 영향이 없다', () => {
    const { report } = buildReport(input(allCompleted()));
    expect(report.externalPlagiarism).toEqual({ status: 'not_checked', provider: 'none' });
    expect(report.verdict).toBe('pass');
  });

  it('대상 종류별 컬럼: 회차는 episode_* , 프로젝트 입력은 settings revision만', () => {
    const ep = buildReport(
      input(allCompleted(), {
        target: target({ targetType: 'episode', subjectKind: 'episode', episodeNumber: 7 }),
      }),
    ).report;
    expect([ep.episodeId, ep.episodeNumber, ep.episodeVersionId, ep.documentId]).toEqual([
      target().targetId,
      7,
      target().versionId,
      null,
    ]);
    const pi = buildReport(
      input(allCompleted(), {
        target: target({
          targetType: 'project_input',
          subjectKind: 'project_input',
          authorship: null,
        }),
      }),
    ).report;
    expect([pi.projectSettingsRevisionId, pi.documentId, pi.episodeId, pi.authorship]).toEqual([
      target().versionId,
      null,
      null,
      null,
    ]);
  });

  it('AC-403-3: 위치를 못 찾은 finding은 unlocated=true, span null', () => {
    const items = allCompleted();
    items[4] = completed('quotation', [fakeFinding('warn', { span: null })]);
    const [finding] = buildReport(input(items)).findings;
    expect(finding).toMatchObject({ unlocated: true, spanStart: null, spanEnd: null });
  });

  it('durationMs는 검사 시작~완료', () => {
    expect(buildReport(input(allCompleted())).report.durationMs).toBe(5000);
  });
});

describe('truncateExcerpt(06 FR-403)', () => {
  it('200자 이하는 그대로, 넘으면 앞 100 + … + 뒤 99(코드포인트)', () => {
    expect(truncateExcerpt('가'.repeat(200))).toBe('가'.repeat(200));
    const long = `${'가'.repeat(100)}${'나'.repeat(50)}${'다'.repeat(99)}`;
    const cut = truncateExcerpt(long);
    expect(Array.from(cut)).toHaveLength(200);
    expect(cut).toBe(`${'가'.repeat(100)}…${'다'.repeat(99)}`);
    expect(Array.from(truncateExcerpt('😀'.repeat(201)))).toHaveLength(200);
  });
});

describe('computeReportHash(07 9.5, D-87)', () => {
  it('FR-471: SHA-256(JCS(보고서 − report_hash·prev_report_hash·created_at + findings ordinal 순))', () => {
    const items = allCompleted();
    items[1] = completed('proper_noun', [fakeFinding('warn'), fakeFinding('pass')]);
    const { report, findings } = buildReport(input(items));
    const hash = computeReportHash(report, findings);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);

    const body = JSON.parse(JSON.stringify({ ...report, findings })) as Parameters<
      typeof canonicalJson
    >[0];
    expect(hash).toBe(createHash('sha256').update(canonicalJson(body), 'utf8').digest('hex'));
  });

  it('제외 컬럼·finding created_at·finding 배열 순서·키 순서는 해시를 바꾸지 않는다', () => {
    const items = allCompleted();
    items[1] = completed('proper_noun', [fakeFinding('warn'), fakeFinding('pass')]);
    const { report, findings } = buildReport(input(items));
    const hash = computeReportHash(report, findings);
    const withExcluded = { reportHash: HASH, prevReportHash: null, createdAt: T1, ...report };
    const reordered = [...findings].reverse().map((f) => ({ createdAt: T0, ...f }));
    expect(computeReportHash(withExcluded, reordered)).toBe(hash);
  });

  it('AC-471-3: finding 한 필드만 바뀌어도 해시가 바뀐다', () => {
    const items = allCompleted();
    items[1] = completed('proper_noun', [fakeFinding('warn')]);
    const { report, findings } = buildReport(input(items));
    const tampered = findings.map((f) => ({ ...f, excerpt: '변조' }));
    expect(computeReportHash(report, tampered)).not.toBe(computeReportHash(report, findings));
    expect(computeReportHash({ ...report, verdict: 'pass' }, findings)).not.toBe(
      computeReportHash(report, findings),
    );
  });
});
