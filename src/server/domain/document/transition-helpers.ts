import 'server-only';

// 문서 전이 서비스 공용 헬퍼(08 1.4). 상태 머신 가드 실패 변환, 행 → 스냅샷, G-NOJOB·G-DEPS 입력 조회.
import { and, eq, inArray } from 'drizzle-orm';

import type { DbOrTx, Tx } from '@/db/client';
import { scoped } from '@/db/owner-scope';
import { documents, episodes, jobs } from '@/db/schema';
import type { DocumentType } from '@/db/schema/enums';
import {
  ConflictError,
  type DomainError,
  ERROR_CODES,
  type ErrorCodeWithStatus,
  GateError,
  NotFoundError,
  ValidationError,
} from '@/server/errors';

import type { DocumentStatusMap } from './dependencies';
import type { DocumentStateSnapshot, GuardFailure } from './state-machine';

export type DocumentRow = typeof documents.$inferSelect;

// 상태 머신 가드 실패(Result) → 도메인 에러(08 1.4). 코드의 HTTP 상태로 클래스를 고른다.
export const guardError = ({ code, details }: GuardFailure): DomainError => {
  const options = details === undefined ? {} : { details };
  switch (ERROR_CODES[code].status) {
    case 400:
      return new ValidationError(code as ErrorCodeWithStatus<400>, options);
    case 404:
      return new NotFoundError(code as ErrorCodeWithStatus<404>, options);
    case 422:
      return new GateError(code as ErrorCodeWithStatus<422>, options);
    default:
      return new ConflictError(code as ErrorCodeWithStatus<409>, options);
  }
};

export const toSnapshot = (row: DocumentRow): DocumentStateSnapshot => ({
  ...row,
  // 저장 행의 check_entry는 CHECK(07 documents)로 draft·stale·null만 남는다.
  checkEntry: row.checkEntry as DocumentStateSnapshot['checkEntry'],
});

// G-DEPS·G-BASIS 입력: 프로젝트 문서 6행의 상태와 승인 버전.
export const statusMapOf = (rows: readonly DocumentRow[]): DocumentStatusMap =>
  Object.fromEntries(
    rows.map((row) => [row.type, { status: row.status, approvedVersionId: row.approvedVersionId }]),
  ) as DocumentStatusMap;

// 프로젝트 문서 6행을 잠근다(같은 프로젝트의 다른 상태 변경과 직렬화, D-716). 호출자가 projects 행을 먼저 잠근다.
export async function lockProjectDocuments(
  tx: Tx,
  ownerId: string,
  projectId: string,
): Promise<DocumentRow[]> {
  return scoped(tx, ownerId)
    .select()
    .from(documents, eq(documents.projectId, projectId))
    .for('update');
}

// G-NOJOB(02 1.4): 문서 대상 queued·running 작업. 색인 작업은 버전 대상이라 걸리지 않는다(D-96).
export async function hasActiveDocumentJob(db: DbOrTx, ownerId: string, documentId: string) {
  const count = await scoped(db, ownerId).count(
    jobs,
    and(
      eq(jobs.targetType, 'document'),
      eq(jobs.targetId, documentId),
      inArray(jobs.status, ['queued', 'running']),
    ),
  );
  return count > 0;
}

// G-NO-EPISODE-JOB(02 1.4): 프로젝트의 어떤 회차도 generating·checking이 아니다.
export async function hasRunningEpisodeJob(db: DbOrTx, ownerId: string, projectId: string) {
  const count = await scoped(db, ownerId).count(
    episodes,
    and(eq(episodes.projectId, projectId), inArray(episodes.status, ['generating', 'checking'])),
  );
  return count > 0;
}

// 문서 행(프로젝트당 type별 1행, 03 FR-103, 잠그지 않음). 행이 없으면 프로젝트가 없거나 다른 소유자의 것이다.
export async function findDocumentRow(
  db: DbOrTx,
  ownerId: string,
  projectId: string,
  docType: DocumentType,
): Promise<DocumentRow | null> {
  const [row] = await scoped(db, ownerId)
    .select()
    .from(documents, eq(documents.projectId, projectId), eq(documents.type, docType))
    .limit(1);
  return row ?? null;
}
