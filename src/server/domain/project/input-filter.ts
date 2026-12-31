import 'server-only';

// J7 input_filter 등록 지점(03 FR-103, 09 1.8, 15 3.2 T-203). 프로젝트 생성(P-01)·설정 리비전 상승(P-04)이
// 같은 트랜잭션 안에서 부른다. 워커 핸들러 연결은 T-301이 한다(그 전에는 jobs 행만 queued로 남는다, D-708).
import type { Tx } from '@/db/client';
import { createJobRow, type DispatchRef } from '@/server/jobs/queue';

export interface InputFilterTarget {
  ownerId: string;
  projectId: string;
  settingsRevisionId: string;
  settingsRev: number;
  now: Date;
}

export function registerInputFilterJob(tx: Tx, target: InputFilterTarget): Promise<DispatchRef> {
  const { ownerId, projectId, settingsRevisionId, settingsRev, now } = target;
  return createJobRow(tx, {
    ownerId,
    projectId,
    type: 'input_filter',
    target: { type: 'project', id: projectId },
    payload: { type: 'input_filter', projectId, settingsRevisionId, settingsRev },
    now,
  });
}
