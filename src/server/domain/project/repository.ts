import 'server-only';

// 프로젝트 저장소(07 5.3·5.4, 03 FR-103~105). 모든 조회는 소유자 범위 헬퍼를 거친다(01 7.7).
// 문서·회차 초기 행(TD-00·TE-00)은 상태 기본값(`draft`·`pending`) 그대로 넣으므로 상태 머신을 거치지 않는다(D-708).
import { desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';

import type { DbOrTx, Tx } from '@/db/client';
import { findOwned, scoped } from '@/db/owner-scope';
import {
  copyrightReports,
  documents,
  episodes,
  jobs,
  planRevisions,
  projects,
  projectSettingsRevisions,
  storyStates,
} from '@/db/schema';
import {
  DOCUMENT_TYPES,
  type DocumentType,
  type GenreTemplate,
  type JobStatus,
} from '@/db/schema/enums';

export type ProjectRow = typeof projects.$inferSelect;
export type ProjectSettingsRevisionRow = typeof projectSettingsRevisions.$inferSelect;

// 진행 중 회차(02 5.1): pending·locked·discarded가 아닌 상태. 활성 작업은 queued·running(09 2.3).
const IN_PROGRESS_EPISODE = sql`${episodes.status} NOT IN ('pending','locked','discarded')`;
const ACTIVE_JOB = sql`${jobs.status} IN ('queued','running')`;

export interface InsertProjectInput {
  id: string;
  ownerId: string;
  title: string;
  genreTemplate: GenreTemplate;
  keywords: string[];
  forbiddenElements: string[];
  ideaMemo: string;
  totalEpisodes: number;
  charsPerEpisodeMin: number;
  charsPerEpisodeMax: number;
  lengthTolerance: number;
  copyrightTextWarnChars: number;
  copyrightTextBlockChars: number;
  inputHash: string;
  now: Date;
}

export interface InsertedProject {
  project: ProjectRow;
  settingsRevision: ProjectSettingsRevisionRow;
  documentIds: Record<DocumentType, string>;
}

// 03 FR-103 1~3단계. 호출자가 연 트랜잭션 안에서 projects → project_settings_revisions(rev 1, 07 5.4) →
// documents 6행(①~⑥) → episodes 1~N화 순서로 넣는다. 어느 하나라도 실패하면 전부 롤백된다(AC-103-2).
export async function insertProjectAggregate(
  tx: Tx,
  input: InsertProjectInput,
): Promise<InsertedProject> {
  const { id: projectId, ownerId, now } = input;
  const [project] = await tx
    .insert(projects)
    .values({
      id: projectId,
      ownerId,
      title: input.title,
      genreTemplate: input.genreTemplate,
      keywords: input.keywords,
      forbiddenElements: input.forbiddenElements,
      ideaMemo: input.ideaMemo,
      totalEpisodes: input.totalEpisodes,
      charsPerEpisodeMin: input.charsPerEpisodeMin,
      charsPerEpisodeMax: input.charsPerEpisodeMax,
      lengthTolerance: input.lengthTolerance,
      copyrightTextWarnChars: input.copyrightTextWarnChars,
      copyrightTextBlockChars: input.copyrightTextBlockChars,
      settingsRev: 1,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  if (project === undefined) throw new Error('[project] projects INSERT 결과가 없음');

  const [settingsRevision] = await tx
    .insert(projectSettingsRevisions)
    .values({
      id: uuidv7(),
      ownerId,
      projectId,
      rev: 1,
      title: input.title,
      genreTemplate: input.genreTemplate,
      keywords: input.keywords,
      forbiddenElements: input.forbiddenElements,
      ideaMemo: input.ideaMemo,
      inputHash: input.inputHash,
      createdAt: now,
    })
    .returning();
  if (settingsRevision === undefined) {
    throw new Error('[project] project_settings_revisions INSERT 결과가 없음');
  }

  // TD-00: status = draft, current/approved_version_id = null(DB 기본값).
  const documentIds = Object.fromEntries(DOCUMENT_TYPES.map((type) => [type, uuidv7()])) as Record<
    DocumentType,
    string
  >;
  await tx.insert(documents).values(
    DOCUMENT_TYPES.map((type) => ({
      id: documentIds[type],
      ownerId,
      projectId,
      type,
      createdAt: now,
      updatedAt: now,
    })),
  );

  // TE-00: 1화 ~ totalEpisodes화, status = pending(DB 기본값). 최대 500행이라 한 문장으로 넣는다.
  await tx.insert(episodes).values(
    Array.from({ length: input.totalEpisodes }, (_, i) => ({
      id: uuidv7(),
      ownerId,
      projectId,
      number: i + 1,
      createdAt: now,
      updatedAt: now,
    })),
  );

  return { project, settingsRevision, documentIds };
}

export const findProject = (db: DbOrTx, ownerId: string, projectId: string) =>
  findOwned(db, ownerId, projects, projectId);

// ── P-02 목록(03 FR-104) ─────────────────────────────────

export interface ProjectCardRow {
  id: string;
  title: string;
  genreTemplate: GenreTemplate;
  totalEpisodes: number;
  lockedCount: number;
  approvedDocumentCount: number;
  inProgressEpisodeCount: number;
  activeJobCount: number;
  updatedAt: Date;
  archivedAt: Date | null;
}

export interface ProjectsCursor {
  updatedAt: Date;
  id: string;
}

// `projects_owner_list_idx(owner_id, archived_at, updated_at DESC, id DESC)`를 타는 키셋 페이지.
// 커서는 ms 단위 ISO 문자열이라 정렬 키도 ms로 자른다(D-693과 같은 이유).
export async function listProjectCards(
  db: DbOrTx,
  ownerId: string,
  query: { archived: boolean; limit: number; cursor?: ProjectsCursor },
): Promise<ProjectCardRow[]> {
  const updatedMs = sql`date_trunc('milliseconds', ${projects.updatedAt})`;
  const count = (expr: ReturnType<typeof sql>) => sql<number>`(${expr})::int`.mapWith(Number);
  return scoped(db, ownerId)
    .select({
      id: projects.id,
      title: projects.title,
      genreTemplate: projects.genreTemplate,
      totalEpisodes: projects.totalEpisodes,
      lockedCount: count(
        sql`select count(*) from ${episodes} where ${episodes.projectId} = ${projects.id} and ${episodes.status} = 'locked'`,
      ),
      approvedDocumentCount: count(
        sql`select count(*) from ${documents} where ${documents.projectId} = ${projects.id} and ${documents.status} = 'approved'`,
      ),
      inProgressEpisodeCount: count(
        sql`select count(*) from ${episodes} where ${episodes.projectId} = ${projects.id} and ${IN_PROGRESS_EPISODE}`,
      ),
      activeJobCount: count(
        sql`select count(*) from ${jobs} where ${jobs.projectId} = ${projects.id} and ${ACTIVE_JOB}`,
      ),
      updatedAt: projects.updatedAt,
      archivedAt: projects.archivedAt,
    })
    .from(
      projects,
      query.archived ? isNotNull(projects.archivedAt) : isNull(projects.archivedAt),
      query.cursor === undefined
        ? undefined
        : sql`(${updatedMs}, ${projects.id}) < (${query.cursor.updatedAt.toISOString()}::timestamptz, ${query.cursor.id}::uuid)`,
    )
    .orderBy(desc(updatedMs), desc(projects.id))
    .limit(query.limit + 1);
}

// ── P-03 상세의 파생 값(08 3.2 `Project`) ─────────────────

export interface ProjectDerivedRows {
  lockedCount: number;
  activeJobCount: number;
  activePlanRevision: { id: string; status: 'generating' | 'proposed'; newTotal: number } | null;
  storyStateAsOf: number;
  // asOf + 1화의 최신 요약·상태 추출 작업(없으면 null)
  latestStoryJob: {
    id: string;
    status: JobStatus;
    episodeNumber: number;
    errorMessage: string | null;
  } | null;
  latestInputReport: {
    id: string;
    verdict: 'pass' | 'warn' | 'block';
    findingCount: number;
  } | null;
  latestInputFilterJobStatus: JobStatus | null;
  usage: { monthUsd: number; totalUsd: number };
}

const toUsd = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export async function loadProjectDerived(
  db: DbOrTx,
  ownerId: string,
  projectId: string,
  monthStart: Date,
): Promise<ProjectDerivedRows> {
  const q = scoped(db, ownerId);
  const [lockedCount, activeJobCount] = await Promise.all([
    q.count(episodes, eq(episodes.projectId, projectId), eq(episodes.status, 'locked')),
    q.count(jobs, eq(jobs.projectId, projectId), ACTIVE_JOB),
  ]);

  const [planRevision] = await q
    .select({
      id: planRevisions.id,
      status: planRevisions.status,
      newTotal: planRevisions.newTotal,
    })
    .from(
      planRevisions,
      eq(planRevisions.projectId, projectId),
      inArray(planRevisions.status, ['generating', 'proposed']),
    )
    .limit(1);

  const [storyState] = await q
    .select({
      asOf: sql<number>`coalesce(max(${storyStates.asOfEpisode}), 0)::int`.mapWith(Number),
    })
    .from(storyStates, eq(storyStates.projectId, projectId));
  const storyStateAsOf = storyState?.asOf ?? 0;

  // 04 FR-253·254: 다음 반영 대상(asOf + 1화)이 확정됐으면 그 회차의 최신 요약·상태 추출 작업을 본다(D-709).
  let latestStoryJob: ProjectDerivedRows['latestStoryJob'] = null;
  if (lockedCount > storyStateAsOf) {
    const episodeNumber = storyStateAsOf + 1;
    const [row] = await q
      .select({ id: jobs.id, status: jobs.status, error: jobs.error })
      .from(
        jobs,
        eq(jobs.projectId, projectId),
        inArray(jobs.type, ['episode_summary', 'state_extraction']),
        eq(jobs.targetType, 'episode'),
        sql`${jobs.targetId} in (select ${episodes.id} from ${episodes} where ${episodes.projectId} = ${projectId} and ${episodes.number} = ${episodeNumber} and ${episodes.status} = 'locked')`,
      )
      .orderBy(desc(jobs.createdAt), desc(jobs.id))
      .limit(1);
    latestStoryJob =
      row === undefined
        ? null
        : {
            id: row.id,
            status: row.status,
            episodeNumber,
            errorMessage: row.error?.message ?? null,
          };
  }

  const [report] = await q
    .select({
      id: copyrightReports.id,
      verdict: copyrightReports.verdict,
      findingCount:
        sql<number>`(${copyrightReports.findingCountBlock} + ${copyrightReports.findingCountWarn} + ${copyrightReports.findingCountNote})::int`.mapWith(
          Number,
        ),
    })
    .from(
      copyrightReports,
      eq(copyrightReports.projectId, projectId),
      eq(copyrightReports.targetType, 'project_input'),
    )
    .orderBy(desc(copyrightReports.createdAt), desc(copyrightReports.id))
    .limit(1);

  const [inputFilterJob] = await q
    .select({ status: jobs.status })
    .from(jobs, eq(jobs.projectId, projectId), eq(jobs.type, 'input_filter'))
    .orderBy(desc(jobs.createdAt), desc(jobs.id))
    .limit(1);

  // 12 3.6: jobs.usage.costEstimateUsd 합. 이번 달은 KST 1일 00:00 이후 생성된 작업이다(D-709).
  const cost = sql`coalesce((${jobs.usage} ->> 'costEstimateUsd')::numeric, 0)`;
  const [usage] = await q
    .select({
      totalUsd: sql<string>`coalesce(sum(${cost}), 0)::text`,
      monthUsd: sql<string>`coalesce(sum(${cost}) filter (where ${jobs.createdAt} >= ${monthStart.toISOString()}::timestamptz), 0)::text`,
    })
    .from(jobs, eq(jobs.projectId, projectId), isNotNull(jobs.usage));

  return {
    lockedCount,
    activeJobCount,
    activePlanRevision:
      planRevision === undefined
        ? null
        : {
            id: planRevision.id,
            status: planRevision.status as 'generating' | 'proposed',
            newTotal: planRevision.newTotal,
          },
    storyStateAsOf,
    latestStoryJob,
    latestInputReport: report ?? null,
    latestInputFilterJobStatus: inputFilterJob?.status ?? null,
    usage: { monthUsd: toUsd(usage?.monthUsd), totalUsd: toUsd(usage?.totalUsd) },
  };
}
