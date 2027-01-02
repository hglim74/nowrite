import 'server-only';

// 프로젝트 저장소(07 5.3·5.4, 03 FR-103~105). 모든 조회는 소유자 범위 헬퍼를 거친다(01 7.7).
// 문서·회차 초기 행(TD-00·TE-00)은 상태 기본값(`draft`·`pending`) 그대로 넣으므로 상태 머신을 거치지 않는다(D-708).
import { asc, desc, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';

import type { DbOrTx, Tx } from '@/db/client';
import { findOwned, ownedBy, scoped } from '@/db/owner-scope';
import {
  copyrightFindings,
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
  type JobType,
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
    // 보드 배너 "‘{name}’({field 라벨}) 외 n−1건"의 첫 발견 사항(ordinal 최소, 06 FR-412, D-745)
    firstFinding: { name: string; field: string | null } | null;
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

  let firstFinding: { name: string; field: string | null } | null = null;
  if (report !== undefined && report.findingCount > 0) {
    const [finding] = await q
      .select({
        name: sql<string | null>`${copyrightFindings.details} ->> 'name'`,
        field: copyrightFindings.field,
        excerpt: copyrightFindings.excerpt,
      })
      .from(
        copyrightFindings,
        eq(copyrightFindings.reportId, report.id),
        eq(copyrightFindings.itemCode, 'input_filter'),
      )
      .orderBy(asc(copyrightFindings.ordinal))
      .limit(1);
    if (finding !== undefined) {
      firstFinding = { name: finding.name ?? finding.excerpt ?? '', field: finding.field };
    }
  }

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
    latestInputReport: report === undefined ? null : { ...report, firstFinding },
    latestInputFilterJobStatus: inputFilterJob?.status ?? null,
    usage: { monthUsd: toUsd(usage?.monthUsd), totalUsd: toUsd(usage?.totalUsd) },
  };
}

// ── P-04~P-06 변경(03 FR-106~108) ─────────────────────────

// 08 1.4 순서 1: 상태 변경 트랜잭션은 projects 행을 먼저 잠근다(D-45). 없거나 다른 소유자면 null.
export async function lockProject(
  tx: Tx,
  ownerId: string,
  projectId: string,
): Promise<ProjectRow | null> {
  const [row] = await scoped(tx, ownerId)
    .select()
    .from(projects, eq(projects.id, projectId))
    .for('update');
  return row ?? null;
}

export type ProjectPatch = Partial<
  Pick<
    typeof projects.$inferInsert,
    | 'title'
    | 'genreTemplate'
    | 'keywords'
    | 'forbiddenElements'
    | 'ideaMemo'
    | 'totalEpisodes'
    | 'charsPerEpisodeMin'
    | 'charsPerEpisodeMax'
    | 'lengthTolerance'
    | 'settingsRev'
    | 'archivedAt'
    | 'copyrightTextWarnChars'
    | 'copyrightTextBlockChars'
    | 'inputFilterDismissedReportId'
  >
> & { updatedAt: Date };

export async function updateProjectRow(
  tx: Tx,
  ownerId: string,
  projectId: string,
  patch: ProjectPatch,
): Promise<ProjectRow> {
  const [row] = await tx
    .update(projects)
    .set(patch)
    .where(ownedBy(projects, ownerId, eq(projects.id, projectId)))
    .returning();
  if (row === undefined) throw new Error('[project] projects UPDATE 결과가 없음');
  return row;
}

// 03 FR-106: ① 입력 설정이 바뀐 리비전의 스냅샷(07 5.4). 제목만 바뀌면 부르지 않는다.
export async function insertSettingsRevision(
  tx: Tx,
  project: ProjectRow,
  inputHash: string,
  now: Date,
): Promise<ProjectSettingsRevisionRow> {
  const [row] = await tx
    .insert(projectSettingsRevisions)
    .values({
      id: uuidv7(),
      ownerId: project.ownerId,
      projectId: project.id,
      rev: project.settingsRev,
      title: project.title,
      genreTemplate: project.genreTemplate,
      keywords: project.keywords,
      forbiddenElements: project.forbiddenElements,
      ideaMemo: project.ideaMemo,
      inputHash,
      createdAt: now,
    })
    .returning();
  if (row === undefined) throw new Error('[project] project_settings_revisions INSERT 결과가 없음');
  return row;
}

// 03 FR-107 허용 조건: ④⑤의 current_version_id가 모두 null ∧ ④⑤ 대상 활성 작업 없음.
// 활성 작업은 G-NOJOB과 같이 `target_type = 'document'` 작업(생성·저작권 검사)만 본다(D-711).
export async function totalEpisodesChangeAllowed(
  tx: Tx,
  ownerId: string,
  projectId: string,
): Promise<boolean> {
  const planDocs = await scoped(tx, ownerId)
    .select({ id: documents.id, currentVersionId: documents.currentVersionId })
    .from(
      documents,
      eq(documents.projectId, projectId),
      inArray(documents.type, ['arc_structure', 'episode_outline']),
    );
  if (planDocs.some((doc) => doc.currentVersionId !== null)) return false;
  if (planDocs.length === 0) return true;
  const activeJobs = await scoped(tx, ownerId).count(
    jobs,
    eq(jobs.projectId, projectId),
    eq(jobs.targetType, 'document'),
    inArray(
      jobs.targetId,
      planDocs.map((doc) => doc.id),
    ),
    ACTIVE_JOB,
  );
  return activeJobs === 0;
}

export interface EpisodeRowsChange {
  added: { from: number; to: number } | null;
  deleted: { from: number; to: number } | null;
}

// 03 FR-107 처리(D-50): 늘리면 (기존 최대 번호 + 1 ~ 새 총 회차) pending 행 추가(TE-00 부수효과),
// 줄이면 번호 > 새 총 회차인 pending 행 물리 삭제(TE-20 부수효과). 허용 조건에서는 모든 회차가 pending이다.
export async function resizePendingEpisodes(
  tx: Tx,
  ownerId: string,
  projectId: string,
  newTotal: number,
  now: Date,
): Promise<EpisodeRowsChange> {
  const [stat] = await scoped(tx, ownerId)
    .select({ maxNumber: sql<number>`coalesce(max(${episodes.number}), 0)::int`.mapWith(Number) })
    .from(episodes, eq(episodes.projectId, projectId));
  const maxNumber = stat?.maxNumber ?? 0;
  if (newTotal > maxNumber) {
    await tx.insert(episodes).values(
      Array.from({ length: newTotal - maxNumber }, (_, i) => ({
        id: uuidv7(),
        ownerId,
        projectId,
        number: maxNumber + i + 1,
        createdAt: now,
        updatedAt: now,
      })),
    );
    return { added: { from: maxNumber + 1, to: newTotal }, deleted: null };
  }
  if (newTotal < maxNumber) {
    const deleted = await tx
      .delete(episodes)
      .where(
        ownedBy(
          episodes,
          ownerId,
          eq(episodes.projectId, projectId),
          gt(episodes.number, newTotal),
          eq(episodes.status, 'pending'),
        ),
      )
      .returning({ number: episodes.number });
    // 허용 조건이 pending만 남는 상태를 보장한다. 아니면 회차 행과 total_episodes가 어긋나므로 롤백한다.
    if (deleted.length !== maxNumber - newTotal) {
      throw new Error('[project] 총 회차 축소 대상에 pending이 아닌 회차가 있음');
    }
    return { added: null, deleted: { from: newTotal + 1, to: maxNumber } };
  }
  return { added: null, deleted: null };
}

// 03 FR-108 보관 가드: 활성 작업(입력 필터 포함)과 generating 회차 조정이 없어야 한다.
export async function findArchiveBlockers(
  tx: Tx,
  ownerId: string,
  projectId: string,
): Promise<{ jobs: { id: string; type: JobType }[]; generatingPlanRevision: boolean }> {
  const activeJobs = await scoped(tx, ownerId)
    .select({ id: jobs.id, type: jobs.type })
    .from(jobs, eq(jobs.projectId, projectId), ACTIVE_JOB)
    .orderBy(asc(jobs.createdAt), asc(jobs.id));
  const generating = await scoped(tx, ownerId).count(
    planRevisions,
    eq(planRevisions.projectId, projectId),
    eq(planRevisions.status, 'generating'),
  );
  return { jobs: activeJobs, generatingPlanRevision: generating > 0 };
}

// P-09(07 5.3, D-241): 숨길 보고서가 같은 프로젝트의 `project_input` 보고서인지 본다.
export async function isProjectInputReport(
  db: DbOrTx,
  ownerId: string,
  projectId: string,
  reportId: string,
): Promise<boolean> {
  const count = await scoped(db, ownerId).count(
    copyrightReports,
    eq(copyrightReports.id, reportId),
    eq(copyrightReports.projectId, projectId),
    eq(copyrightReports.targetType, 'project_input'),
  );
  return count > 0;
}
