import 'server-only';

// 보고서 조립과 무결성 해시(06 FR-470·FR-471, 07 5.18·5.19·9.5, D-87). 순수 함수다.
import { createHash } from 'node:crypto';

import { canonicalJson, type CanonicalJsonValue } from '@/lib/canonical-json';
import type { copyrightFindings, copyrightReports } from '@/db/schema';
import { COPYRIGHT_ITEM_CODES, type CopyrightVerdict, type DocumentType } from '@/db/schema/enums';
import type {
  CopyrightEngine,
  CopyrightItemResult,
  CopyrightReportItems,
  CorpusSnapshot,
  ExternalPlagiarism,
} from '@/db/schema/json-types';

import { CheckIncompleteError } from './errors';
import type { CopyrightTarget, FindingDraft, ItemOutcome } from './types';
import { aggregateVerdict, itemVerdict } from './verdict';

// 해시 입력이 되는 보고서 컬럼. report_hash·prev_report_hash·created_at은 해시에서 빠진다(9.5).
export type ReportValues = Omit<
  typeof copyrightReports.$inferInsert,
  'reportHash' | 'prevReportHash' | 'createdAt'
> & {
  externalPlagiarism: ExternalPlagiarism;
  findingCountBlock: number;
  findingCountWarn: number;
  findingCountNote: number;
};
export type FindingValues = Omit<typeof copyrightFindings.$inferInsert, 'createdAt'>;

export interface ReportDraft {
  report: ReportValues;
  findings: FindingValues[];
}

export interface BuildReportInput {
  id: string;
  target: CopyrightTarget;
  // 항목 6개(순서 무관). 적용 항목이 하나라도 failed면 CheckIncompleteError(D-86)
  items: readonly ItemOutcome[];
  // 발견 사항 ID. 테스트는 결정적 값을 넘긴다
  newFindingId: () => string;
  checkStartedAt: Date;
  checkCompletedAt: Date;
  engine: CopyrightEngine;
  corpusSnapshot: CorpusSnapshot;
  externalPlagiarism?: ExternalPlagiarism;
  jobId: string;
  disclaimerVersion: string;
}

export const EXTERNAL_PLAGIARISM_NOT_CHECKED: ExternalPlagiarism = {
  status: 'not_checked',
  provider: 'none',
};

const EXCERPT_MAX = 200;

// 06 FR-403: 200자를 넘으면 앞 100자 + "…" + 뒤 99자(코드포인트 기준).
export function truncateExcerpt(text: string): string {
  const chars = Array.from(text);
  if (chars.length <= EXCERPT_MAX) return text;
  return `${chars.slice(0, 100).join('')}…${chars.slice(-99).join('')}`;
}

const SUMMARY_MAX = 200;
const clip = (text: string, max: number) => Array.from(text).slice(0, max).join('');

// 대상 종류별 보고서 대상 컬럼(07 5.18 CHECK document_ck·episode_ck·project_input_ck).
function targetColumns(target: CopyrightTarget) {
  const none = {
    documentId: null,
    documentType: null,
    documentVersionId: null,
    episodeId: null,
    episodeNumber: null,
    episodeVersionId: null,
    projectSettingsRevisionId: null,
  };
  switch (target.targetType) {
    case 'document':
      return {
        ...none,
        documentId: target.targetId,
        documentType: target.subjectKind as DocumentType,
        documentVersionId: target.versionId,
      };
    case 'episode':
      return {
        ...none,
        episodeId: target.targetId,
        episodeNumber: target.episodeNumber,
        episodeVersionId: target.versionId,
      };
    case 'project_input':
      return { ...none, projectSettingsRevisionId: target.versionId };
  }
}

function findingValues(
  draft: FindingDraft,
  base: { id: string; ownerId: string; projectId: string; reportId: string; ordinal: number },
  itemCode: FindingValues['itemCode'],
): FindingValues {
  return {
    ...base,
    itemCode,
    verdict: draft.verdict,
    spanStart: draft.span?.start ?? null,
    spanEnd: draft.span?.end ?? null,
    segmentIndex: draft.segmentIndex ?? null,
    segmentStart: draft.segmentStart ?? null,
    segmentEnd: draft.segmentEnd ?? null,
    section: draft.section ?? null,
    field: draft.field ?? null,
    excerpt: draft.excerpt == null ? null : truncateExcerpt(draft.excerpt),
    unlocated: draft.span === null,
    occurrences: draft.occurrences ?? 1,
    evidence: draft.evidence,
    comparison: draft.comparison ?? null,
    details: draft.details ?? {},
  };
}

// 항목 결과 6개 → 보고서 행 값 + 발견 사항 행 값. 판정은 aggregateVerdict(06 FR-460)로 정하고,
// 항목은 COPYRIGHT_ITEM_CODES 순서(AC-470-2), 발견 사항 ordinal은 그 순서 안에서 항목이 낸 순서다.
export function buildReport(input: BuildReportInput): ReportDraft {
  const { target } = input;
  const byCode = new Map(input.items.map((item) => [item.itemCode, item]));

  const verdict = aggregateVerdict(
    input.items.map((item) => ({
      itemCode: item.itemCode,
      applicable: item.applicable,
      status: item.applicable ? item.status : 'completed',
      verdict:
        item.applicable && item.status === 'completed' ? itemVerdict(item.output.findings) : null,
    })),
  );

  const findings: FindingValues[] = [];
  const counts: Record<CopyrightVerdict, number> = { pass: 0, warn: 0, block: 0 };
  const items = COPYRIGHT_ITEM_CODES.map((itemCode): CopyrightItemResult => {
    const outcome = byCode.get(itemCode);
    // aggregateVerdict가 6종 존재·완료를 확인했다. 좁히기용 검사다.
    if (outcome === undefined || (outcome.applicable && outcome.status !== 'completed')) {
      throw new CheckIncompleteError(itemCode);
    }
    if (!outcome.applicable) {
      return {
        itemCode,
        applicable: false,
        verdict: null,
        summary: '적용 대상 아님',
        startedAt: null,
        completedAt: null,
        model: null,
        extra: {},
      };
    }
    const { output } = outcome;
    for (const draft of output.findings) {
      counts[draft.verdict] += 1;
      findings.push(
        findingValues(
          draft,
          {
            id: input.newFindingId(),
            ownerId: target.ownerId,
            projectId: target.projectId,
            reportId: input.id,
            ordinal: findings.length,
          },
          itemCode,
        ),
      );
    }
    return {
      itemCode,
      applicable: true,
      verdict: itemVerdict(output.findings),
      summary: clip(output.summary, SUMMARY_MAX),
      startedAt: outcome.startedAt.toISOString(),
      completedAt: outcome.completedAt.toISOString(),
      model: output.model,
      extra: output.extra ?? {},
    };
  });

  return {
    report: {
      id: input.id,
      ownerId: target.ownerId,
      projectId: target.projectId,
      targetType: target.targetType,
      ...targetColumns(target),
      versionNo: target.versionNo,
      contentHash: target.contentHash,
      authorship: target.authorship,
      verdict,
      items: items as CopyrightReportItems,
      findingCountBlock: counts.block,
      findingCountWarn: counts.warn,
      findingCountNote: counts.pass,
      checkStartedAt: input.checkStartedAt,
      checkCompletedAt: input.checkCompletedAt,
      engine: input.engine,
      settingsSnapshot: target.settingsSnapshot,
      corpusSnapshot: input.corpusSnapshot,
      externalPlagiarism: input.externalPlagiarism ?? EXTERNAL_PLAGIARISM_NOT_CHECKED,
      jobId: input.jobId,
      durationMs: Math.max(0, input.checkCompletedAt.getTime() - input.checkStartedAt.getTime()),
      disclaimerVersion: input.disclaimerVersion,
    },
    findings,
  };
}

// 해시 입력 정규화: Date → ISO 8601, undefined 키 제거(JSONB에 저장되지 않는 값), 그 밖은 JSON 값 그대로.
// 저장 전 값과 DB에서 다시 읽은 행이 같은 정규 JSON이 되게 한다(FR-471-4 검증이 같은 함수를 쓴다).
function toCanonical(value: unknown): CanonicalJsonValue {
  return JSON.parse(JSON.stringify(value)) as CanonicalJsonValue;
}

const HASH_EXCLUDED_REPORT_KEYS = new Set(['reportHash', 'prevReportHash', 'createdAt']);

// 07 9.5: SHA-256(JCS(보고서 컬럼(report_hash·prev_report_hash·created_at 제외) + findings(ordinal 순, created_at 제외))).
// 저장 전 값(ReportDraft)과 DB 행(select 결과) 모두 받는다.
export function computeReportHash(
  report: Readonly<Record<string, unknown>>,
  findings: readonly Readonly<Record<string, unknown>>[],
): string {
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(report)) {
    if (!HASH_EXCLUDED_REPORT_KEYS.has(key)) body[key] = value;
  }
  body.findings = [...findings]
    .sort((a, b) => (a.ordinal as number) - (b.ordinal as number))
    .map((finding) => {
      const rest = { ...finding };
      delete rest.createdAt;
      return rest;
    });
  return createHash('sha256')
    .update(canonicalJson(toCanonical(body)), 'utf8')
    .digest('hex');
}
