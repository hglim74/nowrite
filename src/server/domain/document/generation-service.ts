import 'server-only';

// D-03 AI 생성·전체 재생성·AI 수정 요청(03 FR-121·FR-122, 02 TD-01, 08 3.3). 08 1.4 순서(프로젝트 FOR UPDATE → 404
// → 409 보관 → G-NOJOB → G-DEPS → (revise) CONTENT_EMPTY)로 한 트랜잭션에서 근거를 payload에 고정한 J1 행을 만들고,
// 커밋 뒤 큐에 넣는다. TD-01은 문서 상태를 바꾸지 않으므로 entity.updated를 발행하지 않는다.
import { type Db, getDb } from '@/db/client';
import type { DocumentType } from '@/db/schema/enums';
import { findLatestReportForVersion } from '@/server/domain/copyright';
import { lockProjectForChange } from '@/server/domain/project';
import { ConflictError } from '@/server/errors';
import { type Logger, logger as defaultLogger } from '@/server/infra/logger';
import { createJobRow, dispatchJobs, getQueuePort, type QueuePort } from '@/server/jobs/queue';
import { type Clock, systemClock } from '@/server/lib/clock';

import type { GenerateDocumentBody } from './schemas';
import { transitionDocument } from './state-machine';
import {
  guardError,
  hasActiveDocumentJob,
  lockProjectDocuments,
  statusMapOf,
  toSnapshot,
} from './transition-helpers';

// 08 3.3 D-03 응답(202)
export interface RequestedDocumentGeneration {
  jobId: string;
  documentId: string;
}

export interface DocumentGenerationServiceDeps {
  db: Db;
  queue: QueuePort;
  clock: Clock;
  logger: Logger;
}

export interface DocumentGenerationService {
  request(
    ownerId: string,
    projectId: string,
    docType: DocumentType,
    body: GenerateDocumentBody,
  ): Promise<RequestedDocumentGeneration>;
}

export function createDocumentGenerationService({
  db,
  queue,
  clock,
  logger,
}: DocumentGenerationServiceDeps): DocumentGenerationService {
  return {
    async request(ownerId, projectId, docType, body) {
      const now = new Date(clock.now());
      const result = await db.transaction(async (tx) => {
        const project = await lockProjectForChange(tx, ownerId, projectId, true);
        const rows = await lockProjectDocuments(tx, ownerId, projectId);
        const doc = rows.find((row) => row.type === docType);
        if (doc === undefined) {
          throw new Error(`[document] 프로젝트 ${projectId}에 ${docType} 문서 행이 없음`);
        }
        if (project.archivedAt !== null) throw new ConflictError('PROJECT_ARCHIVED');

        const transition = transitionDocument(
          toSnapshot(doc),
          { type: 'generate_requested', mode: body.mode },
          {
            hasActiveJob: await hasActiveDocumentJob(tx, ownerId, doc.id),
            hasRunningEpisodeJob: false,
            documents: statusMapOf(rows),
            projectSettingsRev: project.settingsRev,
            currentVersion: null,
            blockedContentHashes: [],
            latestReport: null,
          },
        );
        if (!transition.ok) throw guardError(transition.error);
        const effect = transition.value.effects.find((e) => e.type === 'enqueue_generation_job');
        if (effect?.type !== 'enqueue_generation_job') {
          throw new Error('[document] TD-01 전이에 생성 작업 등록 효과가 없음');
        }

        // D-89: blocked 대상이면 최신 block 보고서를 회피 기준으로 고정한다. 회피 맥락은 FR-462(T-307)가 읽는다.
        const latest =
          doc.status === 'blocked' && doc.currentVersionId !== null
            ? await findLatestReportForVersion(tx, ownerId, {
                documentVersionId: doc.currentVersionId,
              })
            : null;
        // 스키마가 trim했다. generate의 빈 추가 지시는 null로 둔다.
        const instruction =
          body.instruction === undefined || body.instruction === '' ? null : body.instruction;
        const ref = await createJobRow(tx, {
          ownerId,
          projectId,
          type: 'document_generation',
          target: { type: 'document', id: doc.id },
          payload: {
            type: 'document_generation',
            documentId: doc.id,
            docType,
            mode: body.mode,
            instruction,
            basis: effect.basis,
            baseVersionId: body.mode === 'revise' ? doc.currentVersionId : null,
            avoidReportId: latest?.verdict === 'block' ? latest.id : null,
            // ④ plan_revision stale의 남은 구간 재구성 맥락은 T-504가 붙인다(D-729).
            planRevision: null,
          },
          now,
        });
        return { ref, documentId: doc.id };
      });

      // 커밋 후 큐 등록(08 1.4 순서 6). 실패해도 응답은 202다(reconciler가 재등록).
      await dispatchJobs([result.ref], { queue, logger });
      return { jobId: result.ref.jobId, documentId: result.documentId };
    },
  };
}

const globalForDocumentGeneration = globalThis as typeof globalThis & {
  __nowriteDocumentGenerationService?: DocumentGenerationService;
};

export function getDocumentGenerationService(): DocumentGenerationService {
  globalForDocumentGeneration.__nowriteDocumentGenerationService ??=
    createDocumentGenerationService({
      db: getDb(),
      queue: getQueuePort(),
      clock: systemClock,
      logger: defaultLogger,
    });
  return globalForDocumentGeneration.__nowriteDocumentGenerationService;
}

export const requestDocumentGeneration: DocumentGenerationService['request'] = (...args) =>
  getDocumentGenerationService().request(...args);
