import 'server-only';

// 프로젝트 서비스(03 FR-103~108, 08 3.2 P-01~P-06). 앱 기본 인스턴스는 getProjectService()가 처음 부를 때 만든다(D-302).
// 문서 6종 요약·집필 게이트는 document 모듈이 만든다(01 3.3: project는 document를 import하지 않는다, D-708).
import { createHash } from 'node:crypto';

import { uuidv7 } from 'uuidv7';

import { type Db, getDb, type Tx } from '@/db/client';
import type { DocumentStatus, DocumentType, GenreTemplate, JobStatus } from '@/db/schema/enums';
import { canonicalJson } from '@/lib/canonical-json';
import { env } from '@/server/config/env';
import { ConflictError, GateError, NotFoundError, ValidationError } from '@/server/errors';
import { createProjectEventPublisher, type PublishProjectEvent } from '@/server/events/publisher';
import type { EventData } from '@/server/events/schemas';
import { type Logger, logger as defaultLogger } from '@/server/infra/logger';
import { dispatchJobs, type DispatchRef, getQueuePort, type QueuePort } from '@/server/jobs/queue';
import { type Clock, systemClock } from '@/server/lib/clock';

import { registerInputFilterJob } from './input-filter';
import { lockProjectForChange } from './lock';
import {
  type EpisodeRowsChange,
  findArchiveBlockers,
  findProject,
  insertProjectAggregate,
  insertSettingsRevision,
  isProjectInputReport,
  listProjectCards,
  loadProjectDerived,
  type ProjectPatch,
  type ProjectRow,
  type ProjectsCursor,
  resizePendingEpisodes,
  totalEpisodesChangeAllowed,
  updateProjectRow,
} from './repository';
import {
  allowedCharRange,
  type CreateProjectBody,
  type ListProjectsQuery,
  type UpdateProjectBody,
} from './schemas';

// 08 3.2 `Project`에서 문서 6종 요약(`documents`)·`writingGate`를 뺀 부분(D-708).
export interface ProjectCore {
  id: string;
  title: string;
  genreTemplate: GenreTemplate;
  keywords: string[];
  totalEpisodes: number;
  charsPerEpisode: { min: number; max: number };
  lengthTolerance: number;
  allowedCharRange: { min: number; max: number };
  forbiddenElements: string[];
  ideaMemo: string;
  settingsRev: number;
  archivedAt: string | null;
  lockedCount: number;
  activePlanRevision: { id: string; status: 'generating' | 'proposed'; newTotal: number } | null;
  storyState: {
    asOfEpisode: number;
    pendingFor: number | null;
    failed: { episodeNumber: number; jobId: string; message: string } | null;
  };
  inputFilter: {
    verdict: 'pass' | 'warn' | null;
    jobStatus: JobStatus | null;
    findingCount: number;
    reportId: string | null;
    dismissed: boolean;
    // 보드 배너용 첫 발견 사항(06 FR-412, D-745). field는 프로젝트 입력 필드 이름
    firstFinding: { name: string; field: string | null } | null;
  };
  usage: { monthUsd: number; totalUsd: number };
  activeJobCount: number;
  createdAt: string;
  updatedAt: string;
}

// 08 3.2 P-02 `ProjectCard`(03 FR-104 카드 항목)
export interface ProjectCard {
  id: string;
  title: string;
  genreTemplate: GenreTemplate;
  totalEpisodes: number;
  lockedCount: number;
  approvedDocumentCount: number;
  gateLabel: 'writable' | 'planning' | 'paused';
  activeJobCount: number;
  updatedAt: string;
  archivedAt: string | null;
}

export interface ProjectList {
  items: ProjectCard[];
  nextCursor: string | null;
}

export interface CreatedProject {
  projectId: string;
  inputFilterJobId: string;
}

// TD-14를 실행한 문서(08 5.3 entity.updated 발행용).
export interface StaledDocument {
  id: string;
  type: DocumentType;
  prevStatus: DocumentStatus;
}

export interface SettingsChangeTarget {
  ownerId: string;
  projectId: string;
  settingsRev: number;
  now: Date;
}

// ① 입력 설정이 바뀐 P-04 트랜잭션 안에서 부르는 TD-14 실행 지점(03 FR-106, 02 9.3 D-614).
// 01 3.3에서 project는 document를 import할 수 없으므로 라우트가 document의 구현을 넘긴다(D-711).
export type ProjectSettingsChangedHook = (
  tx: Tx,
  target: SettingsChangeTarget,
) => Promise<StaledDocument[]>;

export type EpisodeRows = EpisodeRowsChange;

// 08 3.2 P-04 응답에서 `project`를 뺀 부분. `changed`는 08 1.5 D-53(변화 없음 200)이다.
export interface UpdatedProject {
  changed: boolean;
  staleDocuments: DocumentType[];
  inputFilterJobId: string | null;
  episodeRows: EpisodeRows;
}

export interface ProjectServiceDeps {
  db: Db;
  queue: QueuePort;
  clock: Clock;
  logger: Logger;
  publish: PublishProjectEvent;
  // 생성 시 projects.copyright_text_*_chars에 넣는 전역 기본값(03 FR-102, 07 5.3)
  copyrightTextWarnChars: number;
  copyrightTextBlockChars: number;
}

export interface ProjectService {
  createProject(ownerId: string, body: CreateProjectBody): Promise<CreatedProject>;
  listProjects(ownerId: string, query: ListProjectsQuery): Promise<ProjectList>;
  getProject(ownerId: string, projectId: string): Promise<ProjectCore>;
  updateProject(
    ownerId: string,
    projectId: string,
    body: UpdateProjectBody,
    onSettingsChanged: ProjectSettingsChangedHook,
  ): Promise<UpdatedProject>;
  archiveProject(ownerId: string, projectId: string): Promise<{ changed: boolean }>;
  unarchiveProject(ownerId: string, projectId: string): Promise<{ changed: boolean }>;
  dismissInputFilter(
    ownerId: string,
    projectId: string,
    reportId: string,
  ): Promise<{ changed: boolean }>;
}

// 03 FR-107 실패 문구
export const TOTAL_EPISODES_CHANGE_MESSAGE =
  '④ 전체 구성이 작성된 뒤에는 총 회차 조정 기능으로 변경하세요.';

// 키워드 순서만 바뀌어도 "바뀜"이다(03 FR-106: 순서가 프롬프트에 반영된다).
const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((value, i) => value === b[i]);

const NO_EPISODE_ROWS: EpisodeRows = { added: null, deleted: null };

const DOCUMENT_COUNT = 6;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

// "제목 미정 YYYY-MM-DD"의 날짜는 생성 시각의 KST 날짜다(AC-102-5).
export const kstDate = (epochMs: number): string =>
  new Date(epochMs + KST_OFFSET_MS).toISOString().slice(0, 10);

export const defaultProjectTitle = (epochMs: number): string => `제목 미정 ${kstDate(epochMs)}`;

// 이번 달(KST) 1일 00:00의 UTC 시각(12 3.6).
export const kstMonthStart = (epochMs: number): Date => {
  const kst = new Date(epochMs + KST_OFFSET_MS);
  return new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), 1) - KST_OFFSET_MS);
};

// 07 5.4 input_hash: `{title, keywords, forbiddenElements, ideaMemo}` 정규 JSON(RFC 8785)의 SHA-256.
export const projectInputHash = (input: {
  title: string;
  keywords: readonly string[];
  forbiddenElements: readonly string[];
  ideaMemo: string;
}): string =>
  createHash('sha256')
    .update(
      canonicalJson({
        title: input.title,
        keywords: input.keywords,
        forbiddenElements: input.forbiddenElements,
        ideaMemo: input.ideaMemo,
      }),
      'utf8',
    )
    .digest('hex');

// 정렬 키(updated_at, id)를 base64url JSON으로 감싼 불투명 커서(08 1.6, D-111).
export const encodeProjectsCursor = (cursor: ProjectsCursor): string =>
  Buffer.from(JSON.stringify([cursor.updatedAt.toISOString(), cursor.id]), 'utf8').toString(
    'base64url',
  );

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const decodeProjectsCursor = (value: string): ProjectsCursor | null => {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [at, id] = parsed as unknown[];
    if (typeof at !== 'string' || typeof id !== 'string' || !UUID_RE.test(id)) return null;
    const updatedAt = new Date(at);
    if (Number.isNaN(updatedAt.getTime()) || updatedAt.toISOString() !== at) return null;
    return { updatedAt, id };
  } catch {
    return null;
  }
};

const invalidCursor = () =>
  new ValidationError('VALIDATION_ERROR', {
    details: {
      fields: [{ field: 'cursor', code: 'custom', message: '커서 형식이 올바르지 않습니다.' }],
    },
  });

// 03 FR-104 집필 게이트 라벨. 열림 ⇔ 6종 모두 approved(02 4.1). 닫혔는데 확정 회차 ≥ 1 또는 진행 중 회차가 있으면 일시 정지.
export const gateLabelOf = (counts: {
  approvedDocumentCount: number;
  lockedCount: number;
  inProgressEpisodeCount: number;
}): ProjectCard['gateLabel'] => {
  if (counts.approvedDocumentCount === DOCUMENT_COUNT) return 'writable';
  return counts.lockedCount > 0 || counts.inProgressEpisodeCount > 0 ? 'paused' : 'planning';
};

const iso = (value: Date | null): string | null => (value === null ? null : value.toISOString());

// P-04 본문에서 실제로 바뀐 필드만 남긴 패치(03 FR-106 "값이 실제로 바뀐 필드만 영향 판정").
export function diffProjectSettings(
  project: ProjectRow,
  body: UpdateProjectBody,
  nowMs: number,
): { patch: Omit<ProjectPatch, 'updatedAt'>; inputChanged: boolean } {
  const patch: Omit<ProjectPatch, 'updatedAt'> = {};
  if (body.title !== undefined) {
    const title = body.title === '' ? defaultProjectTitle(nowMs) : body.title;
    if (title !== project.title) patch.title = title;
  }
  if (body.genreTemplate !== undefined && body.genreTemplate !== project.genreTemplate) {
    patch.genreTemplate = body.genreTemplate;
  }
  if (body.keywords !== undefined && !sameList(body.keywords, project.keywords)) {
    patch.keywords = body.keywords;
  }
  if (
    body.forbiddenElements !== undefined &&
    !sameList(body.forbiddenElements, project.forbiddenElements)
  ) {
    patch.forbiddenElements = body.forbiddenElements;
  }
  if (body.ideaMemo !== undefined && body.ideaMemo !== project.ideaMemo) {
    patch.ideaMemo = body.ideaMemo;
  }
  if (
    body.charsPerEpisode !== undefined &&
    (body.charsPerEpisode.min !== project.charsPerEpisodeMin ||
      body.charsPerEpisode.max !== project.charsPerEpisodeMax)
  ) {
    patch.charsPerEpisodeMin = body.charsPerEpisode.min;
    patch.charsPerEpisodeMax = body.charsPerEpisode.max;
  }
  if (body.lengthTolerance !== undefined && body.lengthTolerance !== project.lengthTolerance) {
    patch.lengthTolerance = body.lengthTolerance;
  }
  if (body.totalEpisodes !== undefined && body.totalEpisodes !== project.totalEpisodes) {
    patch.totalEpisodes = body.totalEpisodes;
  }
  // D-58: ① 입력(장르 템플릿·키워드·금지 요소·기획 메모)이 바뀌면 리비전 +1. 제목은 입력 필터 대상이지만 올리지 않는다.
  const inputChanged =
    patch.genreTemplate !== undefined ||
    patch.keywords !== undefined ||
    patch.forbiddenElements !== undefined ||
    patch.ideaMemo !== undefined;
  return { patch, inputChanged };
}

export function createProjectService({
  db,
  queue,
  clock,
  logger,
  publish,
  copyrightTextWarnChars,
  copyrightTextBlockChars,
}: ProjectServiceDeps): ProjectService {
  async function createProject(ownerId: string, body: CreateProjectBody): Promise<CreatedProject> {
    const nowMs = clock.now();
    const now = new Date(nowMs);
    const title = body.title ?? defaultProjectTitle(nowMs);
    const projectId = uuidv7();
    const ref = await db.transaction(async (tx) => {
      const { settingsRevision } = await insertProjectAggregate(tx, {
        id: projectId,
        ownerId,
        title,
        genreTemplate: body.genreTemplate,
        keywords: body.keywords,
        forbiddenElements: body.forbiddenElements,
        ideaMemo: body.ideaMemo,
        totalEpisodes: body.totalEpisodes,
        charsPerEpisodeMin: body.charsPerEpisode.min,
        charsPerEpisodeMax: body.charsPerEpisode.max,
        lengthTolerance: body.lengthTolerance,
        copyrightTextWarnChars,
        copyrightTextBlockChars,
        inputHash: projectInputHash({
          title,
          keywords: body.keywords,
          forbiddenElements: body.forbiddenElements,
          ideaMemo: body.ideaMemo,
        }),
        now,
      });
      return registerInputFilterJob(tx, {
        ownerId,
        projectId,
        settingsRevisionId: settingsRevision.id,
        settingsRev: settingsRevision.rev,
        now,
      });
    });
    // 커밋 후 큐 등록(01 2.3-2). 실패해도 reconciler가 재등록한다.
    await dispatchJobs([ref], { queue, logger });
    return { projectId, inputFilterJobId: ref.jobId };
  }

  async function listProjects(ownerId: string, query: ListProjectsQuery): Promise<ProjectList> {
    const cursor = query.cursor === undefined ? undefined : decodeProjectsCursor(query.cursor);
    if (cursor === null) throw invalidCursor();
    const rows = await listProjectCards(db, ownerId, {
      archived: query.archived,
      limit: query.limit,
      cursor,
    });
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map((row) => ({
        id: row.id,
        title: row.title,
        genreTemplate: row.genreTemplate,
        totalEpisodes: row.totalEpisodes,
        lockedCount: row.lockedCount,
        approvedDocumentCount: row.approvedDocumentCount,
        gateLabel: gateLabelOf(row),
        activeJobCount: row.activeJobCount,
        updatedAt: row.updatedAt.toISOString(),
        archivedAt: iso(row.archivedAt),
      })),
      nextCursor:
        rows.length > query.limit && last !== undefined
          ? encodeProjectsCursor({ updatedAt: last.updatedAt, id: last.id })
          : null,
    };
  }

  async function getProject(ownerId: string, projectId: string): Promise<ProjectCore> {
    const project = await findProject(db, ownerId, projectId);
    if (project === null) throw new NotFoundError('PROJECT_NOT_FOUND');
    return toCore(
      project,
      await loadProjectDerived(db, ownerId, projectId, kstMonthStart(clock.now())),
    );
  }

  // 커밋 후 발행(08 1.4 순서 6, 5.3). 실패는 warn으로 남기고 무시한다(DB가 진실 원천).
  async function publishSafely(
    projectId: string,
    events: EventData<'entity.updated'>[],
    now: Date,
  ): Promise<void> {
    for (const data of events) {
      try {
        await publish(projectId, 'entity.updated', data, now);
      } catch (error) {
        logger.warn({ event: 'infra.redis_error', projectId, err: error }, 'event publish failed');
      }
    }
  }

  async function updateProject(
    ownerId: string,
    projectId: string,
    body: UpdateProjectBody,
    onSettingsChanged: ProjectSettingsChangedHook,
  ): Promise<UpdatedProject> {
    const nowMs = clock.now();
    const now = new Date(nowMs);
    const result = await db.transaction(async (tx) => {
      const project = await lockProjectForChange(tx, ownerId, projectId);
      if (body.baseSettingsRev !== undefined && body.baseSettingsRev !== project.settingsRev) {
        throw new ConflictError('VERSION_CONFLICT', {
          details: { settingsRev: project.settingsRev },
        });
      }
      const { patch, inputChanged } = diffProjectSettings(project, body, nowMs);
      if (Object.keys(patch).length === 0) {
        return { changed: false, staled: [], ref: null, episodeRows: NO_EPISODE_ROWS };
      }
      // 03 FR-107(D-50): ④⑤에 버전·활성 작업이 없을 때만. 나머지 변경도 함께 거절된다(트랜잭션 롤백).
      if (
        patch.totalEpisodes !== undefined &&
        !(await totalEpisodesChangeAllowed(tx, ownerId, projectId))
      ) {
        throw new GateError('TOTAL_EPISODES_CHANGE_NOT_ALLOWED', {
          message: TOTAL_EPISODES_CHANGE_MESSAGE,
        });
      }

      const updated = await updateProjectRow(tx, ownerId, projectId, {
        ...patch,
        ...(inputChanged ? { settingsRev: project.settingsRev + 1 } : {}),
        updatedAt: now,
      });
      const episodeRows =
        patch.totalEpisodes === undefined
          ? NO_EPISODE_ROWS
          : await resizePendingEpisodes(tx, ownerId, projectId, patch.totalEpisodes, now);

      let staled: StaledDocument[] = [];
      let ref: DispatchRef | null = null;
      if (inputChanged) {
        const revision = await insertSettingsRevision(tx, updated, projectInputHash(updated), now);
        staled = await onSettingsChanged(tx, {
          ownerId,
          projectId,
          settingsRev: updated.settingsRev,
          now,
        });
        // D-42·D-58: 커밋 후 input_filter 재등록. 제목만 바뀌면 재등록하지 않는다(07 5.4).
        ref = await registerInputFilterJob(tx, {
          ownerId,
          projectId,
          settingsRevisionId: revision.id,
          settingsRev: revision.rev,
          now,
        });
      }
      return { changed: true, staled, ref, episodeRows };
    });

    if (result.ref !== null) await dispatchJobs([result.ref], { queue, logger });
    if (result.changed) {
      await publishSafely(
        projectId,
        [
          { entityType: 'project', entityId: projectId, cause: { kind: 'user' } },
          ...result.staled.map((doc) => ({
            entityType: 'document' as const,
            entityId: doc.id,
            docType: doc.type,
            status: 'stale',
            prevStatus: doc.prevStatus,
            transition: 'TD-14',
            cause: { kind: 'project_settings' as const },
          })),
        ],
        now,
      );
    }
    return {
      changed: result.changed,
      staleDocuments: result.staled.map((doc) => doc.type),
      inputFilterJobId: result.ref?.jobId ?? null,
      episodeRows: result.episodeRows,
    };
  }

  // P-05(03 FR-108, D-51). 이미 보관됨 → 200 changed: false. 활성 작업·generating 조정 → 409.
  async function archiveProject(ownerId: string, projectId: string) {
    const now = new Date(clock.now());
    const changed = await db.transaction(async (tx) => {
      const project = await lockProjectForChange(tx, ownerId, projectId, true);
      if (project.archivedAt !== null) return false;
      const blockers = await findArchiveBlockers(tx, ownerId, projectId);
      if (blockers.jobs.length > 0 || blockers.generatingPlanRevision) {
        throw new ConflictError('PROJECT_HAS_ACTIVE_JOBS', { details: { jobs: blockers.jobs } });
      }
      await updateProjectRow(tx, ownerId, projectId, { archivedAt: now, updatedAt: now });
      return true;
    });
    if (changed) {
      await publishSafely(
        projectId,
        [{ entityType: 'project', entityId: projectId, cause: { kind: 'user' } }],
        now,
      );
    }
    return { changed };
  }

  // P-06(03 FR-108). 1.4의 보관 확인을 적용하지 않는 유일한 상태 변경. 문서·회차 상태는 손대지 않는다.
  async function unarchiveProject(ownerId: string, projectId: string) {
    const now = new Date(clock.now());
    const changed = await db.transaction(async (tx) => {
      const project = await lockProjectForChange(tx, ownerId, projectId, true);
      if (project.archivedAt === null) return false;
      await updateProjectRow(tx, ownerId, projectId, { archivedAt: null, updatedAt: now });
      return true;
    });
    if (changed) {
      await publishSafely(
        projectId,
        [{ entityType: 'project', entityId: projectId, cause: { kind: 'user' } }],
        now,
      );
    }
    return { changed };
  }

  // P-09(06 FR-412, D-156·D-241). 같은 값이면 변화 없음. 보고서 검증 위반은 422 INPUT_FILTER_REPORT_INVALID.
  async function dismissInputFilter(ownerId: string, projectId: string, reportId: string) {
    const now = new Date(clock.now());
    const changed = await db.transaction(async (tx) => {
      const project = await lockProjectForChange(tx, ownerId, projectId);
      if (!(await isProjectInputReport(tx, ownerId, projectId, reportId))) {
        throw new GateError('INPUT_FILTER_REPORT_INVALID', { details: { reportId } });
      }
      if (project.inputFilterDismissedReportId === reportId) return false;
      await updateProjectRow(tx, ownerId, projectId, {
        inputFilterDismissedReportId: reportId,
        updatedAt: now,
      });
      return true;
    });
    if (changed) {
      await publishSafely(
        projectId,
        [{ entityType: 'project', entityId: projectId, cause: { kind: 'user' } }],
        now,
      );
    }
    return { changed };
  }

  return {
    createProject,
    listProjects,
    getProject,
    updateProject,
    archiveProject,
    unarchiveProject,
    dismissInputFilter,
  };
}

function toCore(
  project: ProjectRow,
  derived: Awaited<ReturnType<typeof loadProjectDerived>>,
): ProjectCore {
  const story = derived.latestStoryJob;
  const storyFailed = story?.status === 'failed';
  const report = derived.latestInputReport;
  return {
    id: project.id,
    title: project.title,
    genreTemplate: project.genreTemplate,
    keywords: project.keywords,
    totalEpisodes: project.totalEpisodes,
    charsPerEpisode: { min: project.charsPerEpisodeMin, max: project.charsPerEpisodeMax },
    lengthTolerance: project.lengthTolerance,
    allowedCharRange: allowedCharRange(
      project.charsPerEpisodeMin,
      project.charsPerEpisodeMax,
      project.lengthTolerance,
    ),
    forbiddenElements: project.forbiddenElements,
    ideaMemo: project.ideaMemo,
    settingsRev: project.settingsRev,
    archivedAt: iso(project.archivedAt),
    lockedCount: derived.lockedCount,
    activePlanRevision: derived.activePlanRevision,
    storyState: {
      asOfEpisode: derived.storyStateAsOf,
      pendingFor:
        derived.lockedCount > derived.storyStateAsOf && !storyFailed
          ? derived.storyStateAsOf + 1
          : null,
      failed: storyFailed
        ? { episodeNumber: story.episodeNumber, jobId: story.id, message: story.errorMessage ?? '' }
        : null,
    },
    inputFilter: {
      // 입력 필터 최대 판정은 warn이다(06 FR-411). block 보고서는 만들어지지 않지만 형식상 warn으로 접는다.
      verdict: report === null ? null : report.verdict === 'pass' ? 'pass' : 'warn',
      jobStatus: derived.latestInputFilterJobStatus,
      findingCount: report?.findingCount ?? 0,
      reportId: report?.id ?? null,
      // report가 없으면 undefined라 null(숨기지 않음)과 같지 않다.
      dismissed: report?.id === project.inputFilterDismissedReportId,
      firstFinding: report?.firstFinding ?? null,
    },
    usage: derived.usage,
    activeJobCount: derived.activeJobCount,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
  };
}

const globalForProjects = globalThis as typeof globalThis & {
  __nowriteProjectService?: ProjectService;
};

export function getProjectService(): ProjectService {
  globalForProjects.__nowriteProjectService ??= createProjectService({
    db: getDb(),
    queue: getQueuePort(),
    clock: systemClock,
    logger: defaultLogger,
    publish: createProjectEventPublisher(),
    copyrightTextWarnChars: env.COPYRIGHT_TEXT_WARN_CHARS,
    copyrightTextBlockChars: env.COPYRIGHT_TEXT_BLOCK_CHARS,
  });
  return globalForProjects.__nowriteProjectService;
}
