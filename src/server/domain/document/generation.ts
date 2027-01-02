import 'server-only';

// 문서 AI 생성 결과 반영(03 FR-121·FR-122, 02 TD-02~04, 09 1.2·5.6·5.7). 워커(J1)가 쓰는 도메인 공개 API다.
// 맥락 원천 조회(loadDocumentGenerationSource)는 payload 근거 맵의 승인본만 읽고(D-55), 결과 저장과 실패 복구는
// 작업 래퍼가 projects·jobs 행을 잠근 트랜잭션에서 부른다. LLM·프롬프트는 모른다(01 3.3 domain-no-llm).
import { eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';

import type { DbOrTx, Tx } from '@/db/client';
import { findOwned, ownedBy } from '@/db/owner-scope';
import { documents, projects } from '@/db/schema';
import type { DocumentStatus, DocumentType, GenreTemplate } from '@/db/schema/enums';
import type { DocumentBasis, InputFilterResult, JobResultWarning } from '@/db/schema/json-types';
import { charCount, normalizeNewlines } from '@/lib/text';
import {
  type AvoidBlockSource,
  findAvoidBlockSource,
  findBlockedContentHashes,
} from '@/server/domain/copyright';
import { touchProject } from '@/server/domain/project';
import type { CreateJobRowInput, JobPayloadOf } from '@/server/jobs/queue';

import {
  type CheckSearchSettings,
  documentCheckPayload,
  type DocumentCheckEntityUpdate,
  lockDocument,
  WORKER_EVENT_CONTEXT,
} from './copyright-check';
import { DIRECT_DEPENDENCIES, isBasisCurrent } from './dependencies';
import { ALLOWED_STATUSES, transitionDocument } from './state-machine';
import { validateDocumentStructure } from './structure';
import {
  findDocumentRow,
  guardError,
  lockProjectDocuments,
  statusMapOf,
  toSnapshot,
} from './transition-helpers';
import { DEFAULT_TITLE } from './default-title';
import { findDocumentVersion, insertDocumentVersion, nextVersionNo } from './version-repository';
import { documentContentHash, structureProjectOf } from './version-service';

export type DocumentGenerationPayload = JobPayloadOf<'document_generation'>;

export interface GenerationSourceVersion {
  docType: DocumentType;
  versionId: string;
  versionNo: number;
  content: string;
}

// 09 7.2.1 맥락 항목의 원천. 조립(머리표·블록 배치)은 jobs/context/document-context.ts가 한다.
export interface DocumentGenerationSource {
  documentId: string;
  docType: DocumentType;
  project: {
    settingsRev: number;
    genreTemplate: GenreTemplate;
    // 기본 제목이면 null(10 3.2 fixedTitle)
    fixedTitle: string | null;
    keywords: string[];
    forbiddenElements: string[];
    ideaMemo: string;
    totalEpisodes: number;
    charsPerEpisodeMin: number;
    charsPerEpisodeMax: number;
    lengthTolerance: number;
  };
  // payload 근거 맵의 직접 의존 문서 승인본(02 3.1 의존 순서)
  dependencies: GenerationSourceVersion[];
  // revise의 기준 버전(payload.baseVersionId). generate면 null
  current: GenerationSourceVersion | null;
  // 09 6.2 예상 글자 수: 같은 문서 최근 승인본 글자 수(없으면 null → 문서 종류별 기본값)
  approvedCharCount: number | null;
  // 차단 회피 지시 원천(payload.avoidReportId 보고서의 block 발견 사항, 06 FR-462·D-89). 없으면 null
  avoidBlock: AvoidBlockSource | null;
}

// 09 1.2 preparing. 문서·프로젝트·근거 버전이 없으면 null(불변식 위반, 호출자가 INTERNAL로 끝낸다).
export async function loadDocumentGenerationSource(
  db: DbOrTx,
  ownerId: string,
  projectId: string,
  payload: DocumentGenerationPayload,
): Promise<DocumentGenerationSource | null> {
  const doc = await findOwned(db, ownerId, documents, payload.documentId);
  const project = await findOwned(db, ownerId, projects, projectId);
  if (doc === null || project === null || doc.projectId !== projectId) return null;
  if (doc.type !== payload.docType) return null;

  const basis = payload.basis as Partial<Record<DocumentType, string>>;
  const dependencies: GenerationSourceVersion[] = [];
  for (const depType of DIRECT_DEPENDENCIES[doc.type]) {
    const versionId = basis[depType];
    if (versionId === undefined) return null;
    const depDoc = await findDocumentRow(db, ownerId, projectId, depType);
    if (depDoc === null) return null;
    const version = await findDocumentVersion(db, ownerId, depDoc.id, versionId);
    if (version === null) return null;
    dependencies.push({
      docType: depType,
      versionId: version.id,
      versionNo: version.versionNo,
      content: version.content,
    });
  }

  let current: GenerationSourceVersion | null = null;
  if (payload.mode === 'revise') {
    if (payload.baseVersionId === null) return null;
    const version = await findDocumentVersion(db, ownerId, doc.id, payload.baseVersionId);
    if (version === null) return null;
    current = {
      docType: doc.type,
      versionId: version.id,
      versionNo: version.versionNo,
      content: version.content,
    };
  }

  const approved =
    doc.approvedVersionId === null
      ? null
      : await findDocumentVersion(db, ownerId, doc.id, doc.approvedVersionId);

  return {
    documentId: doc.id,
    docType: doc.type,
    project: {
      settingsRev: project.settingsRev,
      genreTemplate: project.genreTemplate,
      fixedTitle: DEFAULT_TITLE.test(project.title) ? null : project.title,
      keywords: project.keywords,
      forbiddenElements: project.forbiddenElements,
      ideaMemo: project.ideaMemo,
      totalEpisodes: project.totalEpisodes,
      charsPerEpisodeMin: project.charsPerEpisodeMin,
      charsPerEpisodeMax: project.charsPerEpisodeMax,
      lengthTolerance: project.lengthTolerance,
    },
    dependencies,
    current,
    approvedCharCount: approved?.charCount ?? null,
    avoidBlock:
      payload.avoidReportId === null
        ? null
        : await findAvoidBlockSource(db, ownerId, payload.avoidReportId, { documentId: doc.id }),
  };
}

export interface GenerationResultInput {
  ownerId: string;
  jobId: string;
  payload: DocumentGenerationPayload;
  markdown: string;
  // 실제 응답 모델(대체 모델이면 그 ID, D-131)
  model: string | null;
  inputFilterResult: InputFilterResult | null;
  checkSettings: CheckSearchSettings;
  now: Date;
}

export type DocumentGenerationSaveResult =
  | {
      kind: 'saved';
      versionId: string;
      versionNo: number;
      warning: JobResultWarning | null;
      entity: DocumentCheckEntityUpdate;
      // J5 행 입력. 작업 래퍼가 J1을 끝낸 뒤 같은 트랜잭션에서 만든다(09 5.4-3·4).
      followUps: CreateJobRowInput[];
    }
  // 09 5.6 J1: 문서 행이 없거나 프로젝트가 보관됐으면 결과를 버린다.
  | { kind: 'target_changed' };

// TD-02/03(09 5.4-3 ③④). 생성 결과는 항상 새 AI 버전으로 저장한다. 근거가 현재 승인본과 같고 차단 해시와
// 다르면 copyright_check + J5 등록(TD-02), 아니면 draft + 경고(TD-03). J5 행은 같은 트랜잭션에서 만든다.
export async function saveDocumentGenerationResult(
  tx: Tx,
  input: GenerationResultInput,
): Promise<DocumentGenerationSaveResult> {
  const { ownerId, payload, now } = input;
  const doc = await lockDocument(tx, ownerId, payload.documentId);
  if (doc === null) return { kind: 'target_changed' };
  const project = await findOwned(tx, ownerId, projects, doc.projectId);
  if (project?.archivedAt !== null) return { kind: 'target_changed' };
  // 활성 작업 중에는 copyright_check로 갈 수 없지만, 불변식이 깨졌으면 결과를 버린다(02 2.3).
  if (!ALLOWED_STATUSES.generation_succeeded.includes(doc.status)) {
    return { kind: 'target_changed' };
  }

  // lockDocument가 프로젝트 문서 6행을 이미 잠갔다. 같은 행을 다시 읽어 G-BASIS 입력을 만든다.
  const statusMap = statusMapOf(await lockProjectDocuments(tx, ownerId, doc.projectId));
  const basis: DocumentBasis = payload.basis;
  const content = normalizeNewlines(input.markdown);
  const contentHash = documentContentHash(content);
  const blocked = await findBlockedContentHashes(tx, ownerId, { documentId: doc.id });

  const transition = transitionDocument(
    toSnapshot(doc),
    {
      type: 'generation_succeeded',
      mode: payload.mode,
      basis,
      basisFresh: isBasisCurrent(doc.type, basis, statusMap, project.settingsRev),
      matchesBlockedHash: blocked.includes(contentHash),
    },
    WORKER_EVENT_CONTEXT,
  );
  if (!transition.ok) throw guardError(transition.error);

  let checkEntry = doc.checkEntry;
  let enqueueCheck = false;
  let warning: JobResultWarning | null = null;
  for (const effect of transition.value.effects) {
    if (effect.type === 'set_check_entry') checkEntry = effect.value;
    else if (effect.type === 'enqueue_copyright_check') enqueueCheck = true;
    else if (effect.type === 'job_warning') warning = effect.warning;
  }

  const version = await insertDocumentVersion(tx, {
    id: uuidv7(),
    ownerId,
    projectId: doc.projectId,
    documentId: doc.id,
    documentType: doc.type,
    versionNo: await nextVersionNo(tx, ownerId, doc.id),
    content,
    contentHash,
    charCount: charCount(content),
    createdBy: 'ai',
    source: payload.mode === 'generate' ? 'ai_generate' : 'ai_revise',
    instruction: payload.instruction,
    revertedFromVersionId: null,
    basisSnapshot: basis,
    jobId: input.jobId,
    model: input.model,
    structureWarnings: validateDocumentStructure(
      doc.type,
      content,
      await structureProjectOf(tx, ownerId, project, doc.type),
    ),
    inputFilterResult: input.inputFilterResult,
    createdAt: now,
  });

  const next: DocumentStatus = transition.value.next;
  // approved_version_id는 그대로 둔다(AC-122-3). basis는 생성 근거로 바꾼다(02 2.4).
  await tx
    .update(documents)
    .set({ status: next, currentVersionId: version.id, basis, checkEntry, updatedAt: now })
    .where(ownedBy(documents, ownerId, eq(documents.id, doc.id)));

  const followUps: CreateJobRowInput[] = enqueueCheck
    ? [
        {
          ownerId,
          projectId: doc.projectId,
          type: 'copyright_check',
          target: { type: 'document', id: doc.id },
          payload: documentCheckPayload(project, doc.id, version.id, input.checkSettings),
          now,
        },
      ]
    : [];
  await touchProject(tx, ownerId, doc.projectId, now);

  return {
    kind: 'saved',
    versionId: version.id,
    versionNo: version.versionNo,
    warning,
    entity: {
      entityType: 'document',
      entityId: doc.id,
      docType: doc.type,
      status: next,
      prevStatus: doc.status,
      transition: enqueueCheck ? 'TD-02' : 'TD-03',
    },
    followUps,
  };
}

export interface GenerationRecovered {
  entityType: 'document';
  entityId: string;
  docType: DocumentType;
  status: DocumentStatus;
}

// TD-04(09 5.7 `document.onGenerationFailed`). 실패·취소·타임아웃 모두 문서 상태·current_version_id를 바꾸지 않는다.
// job.failed의 recovered에 현재 상태를 싣는다. 문서가 없으면 null.
export async function onDocumentGenerationFailed(
  tx: Tx,
  input: { ownerId: string; documentId: string },
): Promise<GenerationRecovered | null> {
  const doc = await findOwned(tx, input.ownerId, documents, input.documentId);
  if (doc === null) return null;
  return { entityType: 'document', entityId: doc.id, docType: doc.type, status: doc.status };
}
