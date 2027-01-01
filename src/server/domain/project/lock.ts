import 'server-only';

// 상태 변경 요청의 프로젝트 잠금(08 1.4 순서 1·2). 다른 도메인(document 등)의 상태 변경도 같은 순서로 시작한다.
import type { Tx } from '@/db/client';
import { ConflictError, NotFoundError } from '@/server/errors';

import { lockProject, type ProjectRow, updateProjectRow } from './repository';

// projects FOR UPDATE → 404 PROJECT_NOT_FOUND → (보관 해제가 아니면) 409 PROJECT_ARCHIVED.
export async function lockProjectForChange(
  tx: Tx,
  ownerId: string,
  projectId: string,
  allowArchived = false,
): Promise<ProjectRow> {
  const project = await lockProject(tx, ownerId, projectId);
  if (project === null) throw new NotFoundError('PROJECT_NOT_FOUND');
  if (!allowArchived && project.archivedAt !== null) throw new ConflictError('PROJECT_ARCHIVED');
  return project;
}

// 프로젝트 행을 잠그는 상태 변경은 updated_at을 갱신한다(03 FR-104 목록 정렬, D-712).
export async function touchProject(
  tx: Tx,
  ownerId: string,
  projectId: string,
  now: Date,
): Promise<void> {
  await updateProjectRow(tx, ownerId, projectId, { updatedAt: now });
}

// 06 FR-442 텍스트 유사도 기준값 변경(08 C-05). settings_rev는 올리지 않는다(① stale 없음, D-85).
export async function setProjectCopyrightChars(
  tx: Tx,
  ownerId: string,
  projectId: string,
  values: { textWarnChars: number; textBlockChars: number },
  now: Date,
): Promise<ProjectRow> {
  return updateProjectRow(tx, ownerId, projectId, {
    copyrightTextWarnChars: values.textWarnChars,
    copyrightTextBlockChars: values.textBlockChars,
    updatedAt: now,
  });
}
