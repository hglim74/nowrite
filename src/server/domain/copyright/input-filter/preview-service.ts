import 'server-only';

// P-08 프로젝트 맥락 미리보기(08 3.3, 06 FR-411). 소유 확인만 하고(보관 프로젝트도 허용, 쓰기 아님) L1만 돌린다.
import { type DbOrTx, getDb } from '@/db/client';
import { getOwnedOrThrow } from '@/db/owner-scope';
import { projects } from '@/db/schema';

import type { InputFilterPreviewFinding } from '../schemas';
import { previewInputFilter } from './preview';

export async function previewProjectInputFilter(
  ownerId: string,
  projectId: string,
  text: string,
  db: DbOrTx = getDb(),
): Promise<{ findings: InputFilterPreviewFinding[] }> {
  await getOwnedOrThrow(db, ownerId, projects, projectId, 'PROJECT_NOT_FOUND');
  return previewInputFilter(text);
}
