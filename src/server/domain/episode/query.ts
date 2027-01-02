import 'server-only';

// 회차 조회(08 3.4 E-01 목록·E-02 에디터 데이터, 04 FR-201·FR-202). 조회 전용이라 잠그지 않는다. 다음 행동·버튼
// 값은 편의이고, 요청 때 같은 가드를 다시 평가한다(02 6.3). 프로젝트 행 필드(총 회차·보관·상태 기록 배너·진행 중
// 조정)는 project 모듈이 만들고 라우트가 합친다(D-708과 같은 분리).
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { type DbOrTx, getDb } from '@/db/client';
import { ownedBy, scoped } from '@/db/owner-scope';
import {
  approvals,
  consistencyCheckResults,
  copyrightReports,
  documents,
  documentVersions,
  episodeBeatsVersions,
  episodes,
  episodeSummaries,
  episodeVersions,
  jobs,
  storyStates,
} from '@/db/schema';
import type {
  ConsistencyStatus,
  CreatedBy,
  EpisodeStatus,
  EpisodeVersionSource,
} from '@/db/schema/enums';
import type {
  Beat,
  BeatsBasisSnapshot,
  BeatWarning,
  ConsistencyFinding,
  EpisodeResetReason,
  LengthResult,
  StoryForeshadowing,
} from '@/db/schema/json-types';
import { findBlockedContentHashes, findLatestReportForVersion } from '@/server/domain/copyright';
import {
  type DerivedVerdict,
  evaluateWritingGate,
  loadReportSummary,
  parseDocument,
  type ReportSummary,
  type WritingGate,
} from '@/server/domain/document';
import { NotFoundError } from '@/server/errors';
import { type JobSummary, listProjectJobs } from '@/server/jobs/queue';
import { NON_CANCELABLE_JOB_TYPES } from '@/server/jobs/queue-config';

import {
  computeEpisodeActions,
  type EpisodeActions,
  type EpisodeNextAction,
  episodeNextActionOf,
} from './editor-actions';
import { countOverdueForeshadowing, type PlannedForeshadowing } from './foreshadowing-status';
import type { EpisodeGuardContext } from './state-machine';

// 08 1.6 페이지 번호 방식(회차 목록만, D-111). 크기 50 고정.
export const EPISODE_PAGE_SIZE = 50;

export type EpisodeListFilter = 'all' | 'locked' | 'unlocked';

export interface EpisodeListQuery {
  page?: number;
  filter: EpisodeListFilter;
  includeDiscarded: boolean;
}

// 08 3.4 EpisodeRow(04 FR-201 열). title = null은 ⑤ 승인본에 항목이 없음("(아웃라인 없음)", D-748).
export interface EpisodeRow {
  id: string;
  number: number;
  title: string | null;
  status: EpisodeStatus;
  beatCount: number | null;
  charCount: number | null;
  lengthStatus: LengthResult['status'] | null;
  consistency: { high: number; medium: number; low: number } | null;
  verdict: DerivedVerdict | null;
  activeJob: JobSummary | null;
  lockedAt: string | null;
  nextAction: EpisodeNextAction;
  discarded: boolean;
}

// E-01 summary 중 episode 모듈이 만드는 필드. storyState·activePlanRevision은 project가 만든다.
export interface EpisodeListSummary {
  lockedCount: number;
  totalEpisodes: number;
  lockedCharSum: number;
  writingGate: WritingGate;
  overdueForeshadowingCount: number;
}

export interface EpisodeList {
  items: EpisodeRow[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  focusNumber: number;
  summary: EpisodeListSummary;
}

export interface EpisodeQueryProject {
  id: string;
  totalEpisodes: number;
  archived: boolean;
}

// E-02 본문 버전의 일관성 결과(04 FR-234, 07 5.13 consistency_check_results 최신 1행, D-748).
export interface ConsistencyResult {
  id: string;
  status: ConsistencyStatus;
  counts: { high: number; medium: number; low: number };
  truncated: boolean;
  findings: ConsistencyFinding[];
  storyStateAsOf: number;
  checkedAt: string;
}

export interface EpisodeEditorData extends EpisodeActions {
  episode: {
    id: string;
    number: number;
    status: EpisodeStatus;
    preJobStatus: EpisodeStatus | null;
    lockedAt: string | null;
    lockedVersionId: string | null;
    title: string | null;
    resetReason: EpisodeResetReason | null;
    discarded: boolean;
  };
  beats: {
    versionId: string;
    versionNo: number;
    beats: Beat[];
    warnings: BeatWarning[];
    basisSnapshot: BeatsBasisSnapshot | null;
    approvedAt: string | null;
  } | null;
  body: {
    versionId: string;
    versionNo: number;
    segments: string[];
    charCount: number;
    createdBy: CreatedBy;
    source: EpisodeVersionSource;
    length: LengthResult;
    consistency: ConsistencyResult | null;
    verdict: DerivedVerdict;
    latestReport: ReportSummary | null;
  } | null;
  outline: { found: boolean; text: string | null };
  writingGate: WritingGate;
  storyStateReady: boolean;
  activeJob: JobSummary | null;
}

export interface EpisodeLookup {
  includeDiscarded: boolean;
  episodeId?: string;
}

const iso = (value: Date | null): string | null => (value === null ? null : value.toISOString());

// ── 프로젝트 공통 사실 ──────────────────────────────────

interface OutlineItem {
  title: string;
  raw: string;
}

interface ProjectFacts {
  writingGate: WritingGate;
  outline: Map<number, OutlineItem>;
  foreshadowing: PlannedForeshadowing[];
  lockedCount: number;
  latestAsOfEpisode: number | null;
  latestForeshadowing: StoryForeshadowing[];
}

async function loadProjectFacts(
  db: DbOrTx,
  ownerId: string,
  projectId: string,
): Promise<ProjectFacts> {
  const q = scoped(db, ownerId);
  const docs = await q
    .select({
      type: documents.type,
      status: documents.status,
      staleReason: documents.staleReason,
      approvedContent: documentVersions.content,
    })
    .from(documents, eq(documents.projectId, projectId))
    .leftJoin(
      documentVersions,
      ownedBy(documentVersions, ownerId, eq(documentVersions.id, documents.approvedVersionId)),
    );
  if (docs.length === 0) throw new NotFoundError('PROJECT_NOT_FOUND');

  // ⑤ 승인본의 `### n화: 회차 제목`(04 FR-201 제목 열), ④ 승인본의 떡밥 목록(FR-261).
  const outline = new Map<number, OutlineItem>();
  const outlineDoc = docs.find((doc) => doc.type === 'episode_outline');
  if (outlineDoc?.approvedContent != null) {
    const parsed = parseDocument('episode_outline', outlineDoc.approvedContent);
    if (parsed.type === 'episode_outline') {
      for (const item of parsed.data.episodes ?? []) {
        if (!outline.has(item.episode)) {
          outline.set(item.episode, { title: item.title, raw: item.raw });
        }
      }
    }
  }
  let foreshadowing: PlannedForeshadowing[] = [];
  const arcDoc = docs.find((doc) => doc.type === 'arc_structure');
  if (arcDoc?.approvedContent != null) {
    const parsed = parseDocument('arc_structure', arcDoc.approvedContent);
    if (parsed.type === 'arc_structure') foreshadowing = parsed.data.foreshadowing ?? [];
  }

  const lockedCount = await q.count(
    episodes,
    eq(episodes.projectId, projectId),
    eq(episodes.status, 'locked'),
  );
  const [latest] = await q
    .select({ asOf: storyStates.asOfEpisode, foreshadowing: storyStates.foreshadowing })
    .from(storyStates, eq(storyStates.projectId, projectId))
    .orderBy(desc(storyStates.asOfEpisode))
    .limit(1);

  return {
    writingGate: evaluateWritingGate(
      docs.map((doc) => ({ type: doc.type, status: doc.status, staleReason: doc.staleReason })),
    ),
    outline,
    foreshadowing,
    lockedCount,
    latestAsOfEpisode: latest?.asOf ?? null,
    latestForeshadowing: latest?.foreshadowing ?? [],
  };
}

// G-STATE-READY(D-41) 입력. n−1화 요약 존재, 최신 as_of, n−1화 최신 요약·상태 추출 작업 실패 여부.
async function loadStoryState(
  db: DbOrTx,
  ownerId: string,
  projectId: string,
  number: number,
  latestAsOfEpisode: number | null,
): Promise<EpisodeGuardContext['storyState']> {
  if (number === 1) {
    return { previousSummaryExists: true, latestAsOfEpisode, summaryFailed: false };
  }
  const q = scoped(db, ownerId);
  const previousSummaryExists =
    (await q.count(
      episodeSummaries,
      eq(episodeSummaries.projectId, projectId),
      eq(episodeSummaries.episodeNumber, number - 1),
    )) > 0;
  const [previous] = await q
    .select({ id: episodes.id })
    .from(
      episodes,
      eq(episodes.projectId, projectId),
      eq(episodes.number, number - 1),
      eq(episodes.status, 'locked'),
    )
    .limit(1);
  let summaryFailed = false;
  if (previous !== undefined) {
    const [job] = await q
      .select({ status: jobs.status })
      .from(
        jobs,
        eq(jobs.targetType, 'episode'),
        eq(jobs.targetId, previous.id),
        inArray(jobs.type, ['episode_summary', 'state_extraction']),
      )
      .orderBy(desc(jobs.createdAt), desc(jobs.id))
      .limit(1);
    summaryFailed = job?.status === 'failed';
  }
  return { previousSummaryExists, latestAsOfEpisode, summaryFailed };
}

const isStateReady = (number: number, story: EpisodeGuardContext['storyState']): boolean =>
  number === 1 ||
  (story.previousSummaryExists &&
    story.latestAsOfEpisode !== null &&
    story.latestAsOfEpisode >= number - 1);

// 회차 대상 활성 작업. copyright_check·consistency_check가 짝으로 있으면 G-NOJOB 대상(copyright_check)을 고른다.
const activeJobFor = (activeJobs: readonly JobSummary[], episodeId: string): JobSummary | null => {
  const own = activeJobs.filter(
    (job) => job.target.type === 'episode' && job.target.id === episodeId,
  );
  return own.find((job) => job.type !== 'consistency_check') ?? own[0] ?? null;
};

// 02 6.2 파생 판정: 현재 버전 대상 저작권 검사 활성 → checking, 아니면 최신 보고서, 없으면 not_checked.
const derivedVerdict = (
  activeJob: JobSummary | null,
  reported: DerivedVerdict | undefined,
): DerivedVerdict =>
  activeJob?.type === 'copyright_check' ? 'checking' : (reported ?? 'not_checked');

// 현재 버전 대상 최신 보고서 판정(버전 ID → 판정).
async function latestVerdictsOfVersions(
  db: DbOrTx,
  ownerId: string,
  versionIds: readonly string[],
): Promise<Map<string, DerivedVerdict>> {
  const verdicts = new Map<string, DerivedVerdict>();
  if (versionIds.length === 0) return verdicts;
  const rows = await scoped(db, ownerId)
    .select({ versionId: copyrightReports.episodeVersionId, verdict: copyrightReports.verdict })
    .from(copyrightReports, inArray(copyrightReports.episodeVersionId, [...versionIds]))
    .orderBy(desc(copyrightReports.createdAt), desc(copyrightReports.id));
  for (const row of rows) {
    if (row.versionId !== null && !verdicts.has(row.versionId)) {
      verdicts.set(row.versionId, row.verdict);
    }
  }
  return verdicts;
}

// 현재 버전 대상 최신 일관성 결과(버전 ID → 행).
async function latestConsistencyOfVersions(
  db: DbOrTx,
  ownerId: string,
  versionIds: readonly string[],
): Promise<Map<string, typeof consistencyCheckResults.$inferSelect>> {
  const results = new Map<string, typeof consistencyCheckResults.$inferSelect>();
  if (versionIds.length === 0) return results;
  const rows = await scoped(db, ownerId)
    .select()
    .from(
      consistencyCheckResults,
      inArray(consistencyCheckResults.episodeVersionId, [...versionIds]),
    )
    .orderBy(desc(consistencyCheckResults.createdAt), desc(consistencyCheckResults.id));
  for (const row of rows) {
    if (!results.has(row.episodeVersionId)) results.set(row.episodeVersionId, row);
  }
  return results;
}

// ── E-01 목록 ───────────────────────────────────────────

// 필터 적용 후 번호 오름차순. 같은 번호의 폐기 행은 활성 행 뒤에, 폐기 시각 순으로 둔다.
const matchesFilter = (status: EpisodeStatus, query: EpisodeListQuery): boolean => {
  if (status === 'discarded') return query.includeDiscarded;
  if (query.filter === 'locked') return status === 'locked';
  if (query.filter === 'unlocked') return status !== 'locked';
  return true;
};

// 08 1.6: 진행 중 회차, 없으면 확정 회차 수 + 1화. 모두 확정했으면 마지막 확정 회차(D-748).
export const focusNumberOf = (
  rows: readonly { number: number; status: EpisodeStatus }[],
  lockedCount: number,
): number => {
  const inProgress = rows.find(
    (row) => row.status !== 'pending' && row.status !== 'locked' && row.status !== 'discarded',
  );
  if (inProgress !== undefined) return inProgress.number;
  const activeMax = rows.reduce(
    (acc, row) => (row.status === 'discarded' ? acc : Math.max(acc, row.number)),
    0,
  );
  return Math.max(1, Math.min(lockedCount + 1, activeMax));
};

// `page` 생략 시 focusNumber 이상인 첫 행이 든 페이지(없으면 마지막 페이지).
export const defaultPageOf = (
  numbers: readonly number[],
  focusNumber: number,
  pageSize = EPISODE_PAGE_SIZE,
): number => {
  if (numbers.length === 0) return 1;
  const index = numbers.findIndex((n) => n >= focusNumber);
  return Math.floor((index === -1 ? numbers.length - 1 : index) / pageSize) + 1;
};

export async function buildEpisodeList(
  db: DbOrTx,
  ownerId: string,
  project: EpisodeQueryProject,
  activeJobs: readonly JobSummary[],
  query: EpisodeListQuery,
): Promise<EpisodeList> {
  const facts = await loadProjectFacts(db, ownerId, project.id);
  const q = scoped(db, ownerId);

  const all = await q
    .select({ id: episodes.id, number: episodes.number, status: episodes.status })
    .from(episodes, eq(episodes.projectId, project.id))
    .orderBy(asc(episodes.number), sql`${episodes.discardedAt} NULLS FIRST`, asc(episodes.id));
  const focusNumber = focusNumberOf(all, facts.lockedCount);
  const filtered = all.filter((row) => matchesFilter(row.status, query));
  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / EPISODE_PAGE_SIZE));
  const page =
    query.page ??
    defaultPageOf(
      filtered.map((row) => row.number),
      focusNumber,
    );
  const pageIds = filtered
    .slice((page - 1) * EPISODE_PAGE_SIZE, page * EPISODE_PAGE_SIZE)
    .map((row) => row.id);

  const beatsVersion = alias(episodeBeatsVersions, 'current_beats_version');
  const current = alias(episodeVersions, 'current_version');
  const rows =
    pageIds.length === 0
      ? []
      : await q
          .select({
            id: episodes.id,
            number: episodes.number,
            status: episodes.status,
            lockedAt: episodes.lockedAt,
            currentVersionId: episodes.currentVersionId,
            beatCount: beatsVersion.beatCount,
            charCount: current.charCount,
            lengthResult: current.lengthResult,
          })
          .from(episodes, inArray(episodes.id, pageIds))
          .leftJoin(
            beatsVersion,
            and(
              eq(beatsVersion.id, episodes.currentBeatsVersionId),
              eq(beatsVersion.ownerId, ownerId),
            ),
          )
          .leftJoin(
            current,
            and(eq(current.id, episodes.currentVersionId), eq(current.ownerId, ownerId)),
          );
  const byId = new Map(rows.map((row) => [row.id, row]));
  const versionIds = rows.flatMap((row) =>
    row.currentVersionId === null ? [] : [row.currentVersionId],
  );
  const [verdicts, consistency] = await Promise.all([
    latestVerdictsOfVersions(db, ownerId, versionIds),
    latestConsistencyOfVersions(db, ownerId, versionIds),
  ]);

  // 진행 순서 회차(확정 회차 수 + 1화)의 G-STATE-READY만 다음 행동에 쓰인다.
  const nextNumber = facts.lockedCount + 1;
  const nextReady = isStateReady(
    nextNumber,
    await loadStoryState(db, ownerId, project.id, nextNumber, facts.latestAsOfEpisode),
  );

  const items = pageIds.flatMap((id): EpisodeRow[] => {
    const row = byId.get(id);
    if (row === undefined) return [];
    const activeJob = activeJobFor(activeJobs, row.id);
    const checked =
      row.currentVersionId === null ? undefined : consistency.get(row.currentVersionId);
    return [
      {
        id: row.id,
        number: row.number,
        title: facts.outline.get(row.number)?.title ?? null,
        status: row.status,
        beatCount: row.beatCount,
        charCount: row.charCount,
        lengthStatus: row.lengthResult?.status ?? null,
        consistency:
          checked === undefined
            ? null
            : { high: checked.countHigh, medium: checked.countMedium, low: checked.countLow },
        verdict:
          row.currentVersionId === null
            ? null
            : derivedVerdict(activeJob, verdicts.get(row.currentVersionId)),
        activeJob,
        lockedAt: iso(row.lockedAt),
        nextAction: episodeNextActionOf({
          status: row.status,
          number: row.number,
          hasActiveJob: activeJob !== null,
          lockedCount: facts.lockedCount,
          writingGateOpen: facts.writingGate.open,
          storyStateReady: row.number === nextNumber ? nextReady : true,
        }),
        discarded: row.status === 'discarded',
      },
    ];
  });

  const [charSum] = await q
    .select({
      sum: sql<number>`coalesce(sum(${episodeVersions.charCount}), 0)::int`.mapWith(Number),
    })
    .from(episodes, eq(episodes.projectId, project.id), eq(episodes.status, 'locked'))
    .innerJoin(
      episodeVersions,
      ownedBy(episodeVersions, ownerId, eq(episodeVersions.id, episodes.lockedVersionId)),
    );

  return {
    items,
    page,
    pageSize: EPISODE_PAGE_SIZE,
    totalItems,
    totalPages,
    focusNumber,
    summary: {
      lockedCount: facts.lockedCount,
      totalEpisodes: project.totalEpisodes,
      lockedCharSum: charSum?.sum ?? 0,
      writingGate: facts.writingGate,
      overdueForeshadowingCount: countOverdueForeshadowing(
        facts.foreshadowing,
        facts.latestForeshadowing,
        facts.latestAsOfEpisode ?? 0,
      ),
    },
  };
}

// ── E-02 에디터 데이터 ──────────────────────────────────

// `{n}`은 폐기가 아닌 행을 가리키고, 폐기 회차는 `episodeId`로만 연다(04 1.2-3, 08 1.2). `includeDiscarded`는
// 받기만 하고 조회 범위를 바꾸지 않는다(11 5.5 폐기 행 링크 `?episodeId=`, D-748).
async function findEpisodeRow(
  db: DbOrTx,
  ownerId: string,
  projectId: string,
  number: number,
  lookup: EpisodeLookup,
): Promise<typeof episodes.$inferSelect> {
  const base = [eq(episodes.projectId, projectId), eq(episodes.number, number)];
  const [row] = await scoped(db, ownerId)
    .select()
    .from(
      episodes,
      ...base,
      lookup.episodeId === undefined
        ? ne(episodes.status, 'discarded')
        : eq(episodes.id, lookup.episodeId),
    );
  if (row === undefined) throw new NotFoundError('EPISODE_NOT_FOUND');
  return row;
}

export async function loadEpisodeEditor(
  db: DbOrTx,
  ownerId: string,
  project: EpisodeQueryProject,
  activeJobs: readonly JobSummary[],
  number: number,
  lookup: EpisodeLookup,
): Promise<EpisodeEditorData> {
  const facts = await loadProjectFacts(db, ownerId, project.id);
  const row = await findEpisodeRow(db, ownerId, project.id, number, lookup);
  const q = scoped(db, ownerId);

  const [beatsRow] =
    row.currentBeatsVersionId === null
      ? []
      : await q
          .select()
          .from(
            episodeBeatsVersions,
            eq(episodeBeatsVersions.id, row.currentBeatsVersionId),
            eq(episodeBeatsVersions.episodeId, row.id),
          );
  const [bodyRow] =
    row.currentVersionId === null
      ? []
      : await q
          .select()
          .from(
            episodeVersions,
            eq(episodeVersions.id, row.currentVersionId),
            eq(episodeVersions.episodeId, row.id),
          );

  // 승인 시각은 지금 비트 버전을 승인한 기록이다. 다시 연(beats_draft) 비트는 승인 전으로 본다(D-748).
  let approvedAt: string | null = null;
  if (beatsRow !== undefined && row.status !== 'pending' && row.status !== 'beats_draft') {
    const [approval] = await q
      .select({ createdAt: approvals.createdAt })
      .from(
        approvals,
        eq(approvals.targetType, 'episode_beats'),
        eq(approvals.episodeBeatsVersionId, beatsRow.id),
      )
      .orderBy(desc(approvals.createdAt))
      .limit(1);
    approvedAt = iso(approval?.createdAt ?? null);
  }

  const [previous] =
    number === 1
      ? []
      : await q
          .select({ status: episodes.status })
          .from(
            episodes,
            eq(episodes.projectId, project.id),
            eq(episodes.number, number - 1),
            ne(episodes.status, 'discarded'),
          );
  const storyState = await loadStoryState(db, ownerId, project.id, number, facts.latestAsOfEpisode);
  const latest =
    bodyRow === undefined
      ? null
      : await findLatestReportForVersion(db, ownerId, { episodeVersionId: bodyRow.id });
  const blockedContentHashes =
    bodyRow === undefined ? [] : await findBlockedContentHashes(db, ownerId, { episodeId: row.id });
  const consistency =
    bodyRow === undefined
      ? undefined
      : (await latestConsistencyOfVersions(db, ownerId, [bodyRow.id])).get(bodyRow.id);

  // 이 회차(n화)의 요약·상태 기록(E-17 재실행 가드).
  const summaryExists =
    (await q.count(episodeSummaries, eq(episodeSummaries.episodeId, row.id))) > 0;
  const hasActiveStoryJob =
    (await q.count(
      jobs,
      eq(jobs.targetType, 'episode'),
      eq(jobs.targetId, row.id),
      inArray(jobs.type, ['episode_summary', 'state_extraction']),
      inArray(jobs.status, ['queued', 'running']),
    )) > 0;

  const activeJob = activeJobFor(activeJobs, row.id);
  const hasActiveJob = activeJobs.some(
    (job) => job.target.type === 'episode' && job.target.id === row.id,
  );
  const ctx: EpisodeGuardContext = {
    hasActiveJob,
    writingGate: facts.writingGate,
    previousEpisode: previous ?? null,
    storyState,
    currentBeats: beatsRow?.beats ?? null,
    currentVersion:
      bodyRow === undefined
        ? null
        : { id: bodyRow.id, charCount: bodyRow.charCount, contentHash: bodyRow.contentHash },
    blockedContentHashes,
    latestReport: latest,
  };
  const actions = computeEpisodeActions({
    episode: {
      number: row.number,
      status: row.status,
      preJobStatus: row.preJobStatus,
      currentBeatsVersionId: row.currentBeatsVersionId,
      currentVersionId: row.currentVersionId,
      resetReason: row.resetReason,
    },
    ctx,
    archived: project.archived,
    activeJob:
      activeJob === null
        ? null
        : {
            id: activeJob.id,
            cancelRequested: activeJob.cancelRequested,
            cancelable: !NON_CANCELABLE_JOB_TYPES.has(activeJob.type),
          },
    storyStateRetry: {
      summaryExists,
      latestAsOfEpisode: facts.latestAsOfEpisode,
      hasActiveStoryJob,
    },
  });

  const outline = facts.outline.get(row.number);
  return {
    episode: {
      id: row.id,
      number: row.number,
      status: row.status,
      preJobStatus: row.preJobStatus,
      lockedAt: iso(row.lockedAt),
      lockedVersionId: row.lockedVersionId,
      title: outline?.title ?? null,
      resetReason: row.resetReason,
      discarded: row.status === 'discarded',
    },
    beats:
      beatsRow === undefined
        ? null
        : {
            versionId: beatsRow.id,
            versionNo: beatsRow.versionNo,
            beats: beatsRow.beats,
            warnings: beatsRow.warnings,
            basisSnapshot: beatsRow.basisSnapshot,
            approvedAt,
          },
    body:
      bodyRow === undefined
        ? null
        : {
            versionId: bodyRow.id,
            versionNo: bodyRow.versionNo,
            segments: bodyRow.segments,
            charCount: bodyRow.charCount,
            createdBy: bodyRow.createdBy,
            source: bodyRow.source,
            length: bodyRow.lengthResult,
            consistency:
              consistency === undefined
                ? null
                : {
                    id: consistency.id,
                    status: consistency.status,
                    counts: {
                      high: consistency.countHigh,
                      medium: consistency.countMedium,
                      low: consistency.countLow,
                    },
                    truncated: consistency.truncated,
                    findings: consistency.findings,
                    storyStateAsOf: consistency.storyStateAsOf,
                    checkedAt: consistency.checkedAt.toISOString(),
                  },
            verdict: derivedVerdict(activeJob, latest?.verdict),
            latestReport:
              latest === null ? null : await loadReportSummary(db, ownerId, latest.id, bodyRow.id),
          },
    outline: { found: outline !== undefined, text: outline?.raw ?? null },
    writingGate: facts.writingGate,
    storyStateReady: isStateReady(row.number, storyState),
    activeJob,
    ...actions,
  };
}

// J-02 페이지 상한(08 1.6). 프로젝트의 활성 작업은 대상별 1개(검사 짝은 2개)라 이 안에 든다(D-96).
const ACTIVE_JOBS_LIMIT = 100;

const activeProjectJobs = async (ownerId: string, projectId: string) =>
  (await listProjectJobs(ownerId, projectId, { active: true, limit: ACTIVE_JOBS_LIMIT })).items;

// 기본 인스턴스(공유 DB·작업 서비스). 라우트가 쓴다.
export async function getEpisodeList(
  ownerId: string,
  project: EpisodeQueryProject,
  query: EpisodeListQuery,
): Promise<EpisodeList> {
  return buildEpisodeList(
    getDb(),
    ownerId,
    project,
    await activeProjectJobs(ownerId, project.id),
    query,
  );
}

export async function getEpisodeEditor(
  ownerId: string,
  project: EpisodeQueryProject,
  number: number,
  lookup: EpisodeLookup,
): Promise<EpisodeEditorData> {
  return loadEpisodeEditor(
    getDb(),
    ownerId,
    project,
    await activeProjectJobs(ownerId, project.id),
    number,
    lookup,
  );
}
