import 'server-only';

// TD-14 실행(02 2.3, 03 FR-106, D-614). P-04가 ① 입력 설정을 바꾼 트랜잭션 안에서 부른다. 설정 리비전 +1·
// 스냅샷·input_filter 재등록은 프로젝트 도메인이 맡고, 여기서는 승인된 ①만 `stale`(`project_settings_changed`)로 바꾼다.
// project는 document를 import할 수 없으므로 라우트가 이 함수를 `updateProject`의 훅으로 넘긴다(D-711).
import { eq } from 'drizzle-orm';

import type { Tx } from '@/db/client';
import { ownedBy, scoped } from '@/db/owner-scope';
import { documents } from '@/db/schema';
import type { DocumentType } from '@/db/schema/enums';
import type { SettingsChangeTarget, StaledDocument } from '@/server/domain/project';

import { computeSettingsChangeTargets, type DocumentStatusMap } from './dependencies';
import { type DocumentStateSnapshot, transitionDocument } from './state-machine';

export async function applyProjectSettingsChanged(
  tx: Tx,
  { ownerId, projectId, settingsRev, now }: SettingsChangeTarget,
): Promise<StaledDocument[]> {
  const rows = await scoped(tx, ownerId)
    .select()
    .from(documents, eq(documents.projectId, projectId))
    .for('update');
  const byType = new Map(rows.map((row) => [row.type, row]));
  const statusMap = Object.fromEntries(
    rows.map((row) => [row.type, { status: row.status, approvedVersionId: row.approvedVersionId }]),
  ) as DocumentStatusMap;

  const staled: StaledDocument[] = [];
  for (const type of computeSettingsChangeTargets(statusMap)) {
    const row = byType.get(type);
    if (row === undefined)
      throw new Error(`[document] 프로젝트 ${projectId}에 ${type} 문서 행이 없음`);
    // TD-14는 시스템 전이라 사용자 가드가 없다(08 3.2 P-04). 상태 허용·대상 type만 확인한다.
    // 저장 행의 check_entry는 CHECK(07 documents)로 draft·stale·null만 남는다.
    const result = transitionDocument(
      { ...row, checkEntry: row.checkEntry as DocumentStateSnapshot['checkEntry'] },
      { type: 'project_settings_changed' },
      {
        hasActiveJob: false,
        hasRunningEpisodeJob: false,
        documents: statusMap,
        projectSettingsRev: settingsRev,
        currentVersion: null,
        blockedContentHashes: [],
        latestReport: null,
      },
    );
    if (!result.ok) {
      throw new Error(`[document] TD-14 전이 실패: ${type} ${result.error.code}`);
    }
    await tx
      .update(documents)
      .set({
        status: result.value.next,
        staleReason: 'project_settings_changed',
        staleSourceDocumentType: null,
        staleSourcePlanRevisionId: null,
        updatedAt: now,
      })
      .where(ownedBy(documents, ownerId, eq(documents.id, row.id)));
    staled.push({ id: row.id, type: type satisfies DocumentType, prevStatus: row.status });
  }
  return staled;
}
