import 'server-only';

// 프로젝트 서비스(03 FR-103~105, 08 3.2 P-01~P-03). 앱 기본 인스턴스는 getProjectService()가 처음 부를 때 만든다(D-302).
// 문서 6종 요약·집필 게이트는 document 모듈이 만든다(01 3.3: project는 document를 import하지 않는다, D-708).
import { createHash } from 'node:crypto';

import { uuidv7 } from 'uuidv7';

import { type Db, getDb } from '@/db/client';
import type { GenreTemplate, JobStatus } from '@/db/schema/enums';
import { canonicalJson } from '@/lib/canonical-json';
import { env } from '@/server/config/env';
import { NotFoundError, ValidationError } from '@/server/errors';
import { type Logger, logger as defaultLogger } from '@/server/infra/logger';
import { dispatchJobs, getQueuePort, type QueuePort } from '@/server/jobs/queue';
import { type Clock, systemClock } from '@/server/lib/clock';

import { registerInputFilterJob } from './input-filter';
import {
  findProject,
  insertProjectAggregate,
  listProjectCards,
  loadProjectDerived,
  type ProjectRow,
  type ProjectsCursor,
} from './repository';
import { allowedCharRange, type CreateProjectBody, type ListProjectsQuery } from './schemas';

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

export interface ProjectServiceDeps {
  db: Db;
  queue: QueuePort;
  clock: Clock;
  logger: Logger;
  // 생성 시 projects.copyright_text_*_chars에 넣는 전역 기본값(03 FR-102, 07 5.3)
  copyrightTextWarnChars: number;
  copyrightTextBlockChars: number;
}

export interface ProjectService {
  createProject(ownerId: string, body: CreateProjectBody): Promise<CreatedProject>;
  listProjects(ownerId: string, query: ListProjectsQuery): Promise<ProjectList>;
  getProject(ownerId: string, projectId: string): Promise<ProjectCore>;
}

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

export function createProjectService({
  db,
  queue,
  clock,
  logger,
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

  return { createProject, listProjects, getProject };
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
    copyrightTextWarnChars: env.COPYRIGHT_TEXT_WARN_CHARS,
    copyrightTextBlockChars: env.COPYRIGHT_TEXT_BLOCK_CHARS,
  });
  return globalForProjects.__nowriteProjectService;
}
