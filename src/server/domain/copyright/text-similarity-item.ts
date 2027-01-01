import 'server-only';

// 텍스트 유사도 검사 항목(06 FR-440·FR-441, 09 1.6 `text_similarity`, 09 3.4, D-129). LLM 없이 DB 계산한다.
// 시작 전 같은 소유자의 활성 J10을 2초 간격 최대 120초 기다리고, 남으면 그대로 계산해 대기 소스를 extra에 남긴다.
import type { DbOrTx } from '@/db/client';
import { DOCUMENT_TYPES } from '@/db/schema/enums';
import type { CorpusSnapshot } from '@/db/schema/json-types';
import type { Logger } from '@/server/infra/logger';
import type { Clock } from '@/server/lib/clock';

import {
  createSqlTextCorpus,
  findPendingTextIndexSourceIds,
  loadCorpusSnapshot,
} from './text-corpus-repository';
import {
  computeTextSimilarity,
  type JudgedTextMatch,
  type TextCorpus,
  type TextThresholds,
} from './text-similarity';
import type { CopyrightCheckItem, CopyrightTarget, FindingDraft, ItemRunOutput } from './types';

// 09 3.4 색인 대기
export const TEXT_INDEX_WAIT_MS = 120_000;
export const TEXT_INDEX_POLL_MS = 2_000;

// 항목 결과 extra(06 FR-441 thresholds·corpus, 09 1.6 corpusPendingSourceIds). 핸들러가 보고서·jobs.result에 옮긴다.
export interface TextSimilarityExtra {
  thresholds: TextThresholds;
  corpus: CorpusSnapshot;
  corpusPendingSourceIds: string[];
}

export interface TextSimilarityItemDeps {
  db: DbOrTx;
  clock: Clock;
  logger: Logger;
  // 테스트 주입점. 기본은 SQL 코퍼스
  corpusFor?: (ownerId: string) => TextCorpus;
  waitMs?: number;
  pollMs?: number;
}

const DOC_MARKS = ['①', '②', '③', '④', '⑤', '⑥'] as const;

// 대상 원문 코드포인트 오프셋이 속한 H2 제목(06 FR-403 문서 section). H2 앞이면 null.
export function h2SectionAt(chars: readonly string[], offset: number): string | null {
  const text = chars.slice(0, offset).join('');
  let section: string | null = null;
  for (const line of text.split('\n')) {
    const m = /^##(?!#)\s+(.+?)\s*#*\s*$/.exec(line);
    if (m?.[1] !== undefined) section = m[1];
  }
  return section;
}

function sourceLabel(match: JudgedTextMatch): string {
  const { source } = match;
  const where =
    source.sourceType === 'document' && source.docType !== null
      ? `${DOC_MARKS[DOCUMENT_TYPES.indexOf(source.docType)] ?? ''} v${String(source.versionNo)}`
      : `${String(source.episodeNumber ?? 0)}화 v${String(source.versionNo)}`;
  const owner = match.sameProject ? '같은 작품' : `다른 작품 「${source.projectTitle}」`;
  return `${owner} ${where}`;
}

// 06 FR-441 출력 형식(구간마다 finding 1건).
export function toTextFinding(
  target: Pick<CopyrightTarget, 'targetType' | 'text'>,
  match: JudgedTextMatch,
  targetChars: readonly string[] = Array.from(target.text),
): FindingDraft {
  const { source } = match;
  const others = match.otherSources > 0 ? ` (다른 출처 ${String(match.otherSources)}곳)` : '';
  return {
    verdict: match.verdict,
    span: match.span,
    section: target.targetType === 'document' ? h2SectionAt(targetChars, match.span.start) : null,
    excerpt: targetChars.slice(match.span.start, match.span.end).join(''),
    evidence: `${match.rule}: ${sourceLabel(match)}와 정규화 기준 연속 ${String(match.matchLength)}자 일치${others}`,
    details: {
      matchLength: match.matchLength,
      rule: match.rule,
      source: {
        sourceType: 'self_corpus',
        projectId: source.projectId,
        projectTitle: source.projectTitle,
        targetType: source.sourceType,
        ...(source.docType === null ? {} : { docType: source.docType }),
        ...(source.episodeNumber === null ? {} : { episodeNumber: source.episodeNumber }),
        versionId: source.sourceVersionId,
        versionNo: source.versionNo,
        span: source.span,
        excerpt: source.text,
      },
      otherSources: match.otherSources,
      sameProject: match.sameProject,
    },
  };
}

export function createTextSimilarityItem(deps: TextSimilarityItemDeps): CopyrightCheckItem {
  const { db, clock, logger } = deps;
  const waitMs = deps.waitMs ?? TEXT_INDEX_WAIT_MS;
  const pollMs = deps.pollMs ?? TEXT_INDEX_POLL_MS;
  const corpusFor = deps.corpusFor ?? ((ownerId: string) => createSqlTextCorpus(db, ownerId));

  // 09 3.4. 활성 J10이 없어질 때까지 기다리고, 마감 뒤에도 남은 소스 버전 ID를 돌려준다.
  async function waitForIndex(ownerId: string, signal?: AbortSignal): Promise<string[]> {
    const deadline = clock.now() + waitMs;
    for (;;) {
      const pending = await findPendingTextIndexSourceIds(db, ownerId);
      if (pending.length === 0) return [];
      const left = deadline - clock.now();
      if (left <= 0) return pending;
      await clock.sleep(Math.min(pollMs, left), signal);
    }
  }

  return {
    itemCode: 'text_similarity',
    async run(target, ctx): Promise<ItemRunOutput> {
      const pending = await waitForIndex(target.ownerId, ctx.signal);
      if (pending.length > 0) {
        logger.warn(
          {
            event: 'copyright.corpus_pending',
            ownerId: target.ownerId,
            projectId: target.projectId,
            pendingSourceCount: pending.length,
            waitedMs: waitMs,
          },
          '텍스트 색인 대기 시간 초과, 색인 전 출처를 빼고 계산',
        );
      }
      const thresholds: TextThresholds = {
        warn: target.settingsSnapshot.textWarnChars,
        block: target.settingsSnapshot.textBlockChars,
      };
      const result = await computeTextSimilarity(
        {
          projectId: target.projectId,
          targetType: target.targetType,
          text: target.text,
          excludeSourceVersionIds: target.excludeSourceVersionIds,
          thresholds,
        },
        corpusFor(target.ownerId),
      );
      const corpus = await loadCorpusSnapshot(db, target.ownerId, target);
      const chars = Array.from(target.text);
      const findings = result.matches.map((match) => toTextFinding(target, match, chars));
      const blocks = findings.filter((f) => f.verdict === 'block').length;
      const summary =
        findings.length === 0
          ? `연속 ${String(thresholds.warn)}자 이상 일치 없음`
          : `연속 일치 ${String(findings.length)}건(차단 ${String(blocks)}건, 기준 ${String(thresholds.warn)}/${String(thresholds.block)}자)`;
      const extra: TextSimilarityExtra = { thresholds, corpus, corpusPendingSourceIds: pending };
      return { findings, summary, model: null, extra: { ...extra } };
    },
  };
}
