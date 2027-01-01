// 보고서·발견 사항 저장과 해시 체인(06 FR-470·FR-471, 07 5.18·5.19·9.5, D-87, T-207).
// 프로젝트 입력 대상 보고서로 체인을 만든다. 문서·회차 대상 CHECK는 T-104 스키마 테스트가 본다.
import { asc, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { getDb } from '@/db/client';
import { copyrightFindings, copyrightReports, projectSettingsRevisions } from '@/db/schema';
import { COPYRIGHT_ITEM_CODES } from '@/db/schema/enums';
import {
  buildReport,
  computeReportHash,
  findCopyrightReport,
  type FindingDraft,
  insertCopyrightReport,
  type ItemOutcome,
} from '@/server/domain/copyright';
import { lockProjectForChange } from '@/server/domain/project';

import { seedOwner, seedProject, type SeededOwner } from '../../helpers/factories';
import { fakeCopyrightEngine, fakeFinding } from '../../helpers/fake-copyright';

const db = () => getDb();

let owner: SeededOwner;

beforeAll(async () => {
  owner = await seedOwner({ loginId: 'copyright-chain' });
});

afterAll(() => {
  owner.auth.dispose();
});

const T0 = new Date('2027-01-01T00:00:00.000Z');

const seedInputTarget = async () => {
  const { projectId, inputFilterJobId } = await seedProject({ ownerId: owner.user.id });
  const [revision] = await db()
    .select()
    .from(projectSettingsRevisions)
    .where(eq(projectSettingsRevisions.projectId, projectId));
  if (revision === undefined) throw new Error('no settings revision');
  return { projectId, jobId: inputFilterJobId, revision };
};

type Seeded = Awaited<ReturnType<typeof seedInputTarget>>;

// 프로젝트 입력 보고서 1건 저장. input_filter 발견 사항만 있고 나머지 5종은 비적용(06 FR-401).
const storeReport = async (seeded: Seeded, findings: FindingDraft[], now: Date) => {
  const items: ItemOutcome[] = COPYRIGHT_ITEM_CODES.map((itemCode) =>
    itemCode === 'input_filter'
      ? {
          itemCode,
          applicable: true,
          status: 'completed',
          startedAt: now,
          completedAt: now,
          output: { findings, summary: '입력 필터', model: 'claude-haiku-5-5' },
        }
      : { itemCode, applicable: false },
  );
  const draft = buildReport({
    id: uuidv7(),
    target: {
      ownerId: owner.user.id,
      projectId: seeded.projectId,
      targetType: 'project_input',
      targetId: seeded.projectId,
      versionId: seeded.revision.id,
      versionNo: seeded.revision.rev,
      subjectKind: 'project_input',
      episodeNumber: null,
      text: '',
      contentHash: seeded.revision.inputHash,
      authorship: null,
      versionSource: null,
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
    },
    items,
    newFindingId: uuidv7,
    checkStartedAt: now,
    checkCompletedAt: now,
    engine: fakeCopyrightEngine(),
    corpusSnapshot: { documents: 0, episodes: 0, shingleRows: 0, indexedUntil: null },
    jobId: seeded.jobId,
    disclaimerVersion: '2026-12-28',
  });
  return db().transaction(async (tx) => {
    await lockProjectForChange(tx, owner.user.id, seeded.projectId);
    return insertCopyrightReport(tx, draft, now);
  });
};

const reportsOf = (projectId: string) =>
  db()
    .select()
    .from(copyrightReports)
    .where(eq(copyrightReports.projectId, projectId))
    .orderBy(asc(copyrightReports.createdAt), asc(copyrightReports.id));

describe('copyright 보고서 해시 체인(06 FR-471, 07 9.5)', () => {
  it('AC-471-2: 보고서 3건 → 첫 prev는 null, 이후 prev = 직전 reportHash', async () => {
    const seeded = await seedInputTarget();
    const first = await storeReport(seeded, [], T0);
    const second = await storeReport(seeded, [fakeFinding('warn')], new Date(T0.getTime() + 1000));
    const third = await storeReport(seeded, [], new Date(T0.getTime() + 2000));

    expect(first.report.prevReportHash).toBeNull();
    expect(second.report.prevReportHash).toBe(first.report.reportHash);
    expect(third.report.prevReportHash).toBe(second.report.reportHash);
    expect((await reportsOf(seeded.projectId)).map((r) => r.id)).toEqual([
      first.report.id,
      second.report.id,
      third.report.id,
    ]);
  });

  it('FR-471-4: DB에서 다시 읽은 행으로 재계산한 해시가 저장된 report_hash와 같다', async () => {
    const seeded = await seedInputTarget();
    const stored = await storeReport(
      seeded,
      [
        fakeFinding('warn', { field: 'keywords', excerpt: '회귀' }),
        fakeFinding('pass', { span: null, field: 'ideaMemo', details: { rule: 'R-IF-1' } }),
      ],
      T0,
    );
    const reread = await findCopyrightReport(db(), owner.user.id, stored.report.id);
    if (reread === null) throw new Error('report not found');
    expect(reread.findings.map((f) => f.ordinal)).toEqual([0, 1]);
    expect(computeReportHash(reread.report, reread.findings)).toBe(stored.report.reportHash);
    expect(reread.report.reportHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('AC-470-1: 보고서와 발견 사항이 같은 트랜잭션에 저장되고 필드가 채워진다', async () => {
    const seeded = await seedInputTarget();
    const stored = await storeReport(seeded, [fakeFinding('warn'), fakeFinding('pass')], T0);
    expect(stored.report).toMatchObject({
      targetType: 'project_input',
      projectSettingsRevisionId: seeded.revision.id,
      verdict: 'warn',
      findingCountWarn: 1,
      findingCountNote: 1,
      findingCountBlock: 0,
      externalPlagiarism: { status: 'not_checked', provider: 'none' },
    });
    const rows = await db()
      .select()
      .from(copyrightFindings)
      .where(eq(copyrightFindings.reportId, stored.report.id))
      .orderBy(asc(copyrightFindings.ordinal));
    expect(rows.map((r) => [r.ordinal, r.verdict, r.evidence])).toEqual([
      [0, 'warn', 'R-FAKE-1'],
      [1, 'pass', 'R-FAKE-1'],
    ]);
  });

  it('D-721: 시계가 체인 끝보다 같거나 이르면 created_at을 끝 + 1ms로 올려 순서를 지킨다', async () => {
    const seeded = await seedInputTarget();
    const first = await storeReport(seeded, [], T0);
    const second = await storeReport(seeded, [], new Date(T0.getTime() - 5000));
    expect(second.report.createdAt.getTime()).toBe(first.report.createdAt.getTime() + 1);
    expect(second.report.prevReportHash).toBe(first.report.reportHash);
  });

  it('체인은 프로젝트 단위다: 다른 프로젝트의 첫 보고서 prev는 null', async () => {
    const a = await seedInputTarget();
    const b = await seedInputTarget();
    await storeReport(a, [], T0);
    const other = await storeReport(b, [], new Date(T0.getTime() + 1000));
    expect(other.report.prevReportHash).toBeNull();
  });

  it('AC-471-1: 저장된 보고서 UPDATE는 append_only_table로 거부된다', async () => {
    const seeded = await seedInputTarget();
    const stored = await storeReport(seeded, [], T0);
    const error = await db()
      .update(copyrightReports)
      .set({ verdict: 'block' })
      .where(eq(copyrightReports.id, stored.report.id))
      .then(
        () => null,
        (e: unknown) => e as Error & { cause?: Error },
      );
    expect(error).not.toBeNull();
    expect(error?.cause?.message ?? error?.message).toContain('append_only_table');
  });

  it('다른 소유자는 보고서를 조회하지 못한다(NFR-409)', async () => {
    const seeded = await seedInputTarget();
    const stored = await storeReport(seeded, [], T0);
    expect(await findCopyrightReport(db(), uuidv7(), stored.report.id)).toBeNull();
  });
});
