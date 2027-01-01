import 'server-only';

// J5 검사 항목 실행(06 FR-402, 09 1.6 `checking` 단계). `input_filter` → `text_similarity`를 차례로 끝내고
// LLM 항목 3묶음(`proper_noun`, `plot_similarity`, `quotation`+`trademark_person`)을 최대 3개 병렬로 돌린다.
// 적용 항목 하나라도 실패하면 나머지 묶음을 중단하고 CheckIncompleteError로 끝난다(D-86, 보고서 없음).
import { COPYRIGHT_ITEM_CODES, type CopyrightItemCode } from '@/db/schema/enums';
import type { JobErrorCause } from '@/db/schema/json-types';
import { ExternalError } from '@/server/errors';

import { CheckIncompleteError } from './errors';
import { isItemApplicable, type CopyrightItemRegistry } from './registry';
import type { CopyrightTarget, ItemOutcome, ItemRunContext } from './types';

// 06 FR-402 진행 이벤트 stage. 08 5.4 `checking` 단계의 하위 구분이다.
export type CheckStage =
  'input_filter' | 'text_similarity' | 'proper_noun' | 'plot_similarity' | 'quotation_trademark';

interface StageGroup {
  stage: CheckStage;
  items: readonly CopyrightItemCode[];
}

const SEQUENTIAL_STAGES: readonly StageGroup[] = [
  { stage: 'input_filter', items: ['input_filter'] },
  { stage: 'text_similarity', items: ['text_similarity'] },
];

const PARALLEL_STAGES: readonly StageGroup[] = [
  { stage: 'proper_noun', items: ['proper_noun'] },
  { stage: 'plot_similarity', items: ['plot_similarity'] },
  { stage: 'quotation_trademark', items: ['quotation', 'trademark_person'] },
];

// 09 6.2 J5: done / total = 끝난 적용 항목 수 / 적용 항목 수(1~6), item = 가장 최근에 시작한 항목.
export interface CheckStageProgress {
  stage: CheckStage;
  item: CopyrightItemCode;
  done: number;
  total: number;
}

export interface RunCopyrightItemsOptions {
  registry: CopyrightItemRegistry;
  // 작업 취소·마감 신호. 중단되면 원래 오류를 그대로 던져 작업 래퍼가 JOB_CANCELED·JOB_TIMEOUT으로 분류한다.
  signal: AbortSignal;
  now: () => Date;
  // 항목이 시작될 때 부른다. 진행 보고 실패로 검사를 멈추지 않도록 호출자가 오류를 삼킨다.
  onItemStart?: (progress: CheckStageProgress) => Promise<void>;
  jobId?: string;
  onLlmResult?: ItemRunContext['onLlmResult'];
}

const CAUSES: ReadonlySet<string> = new Set<JobErrorCause>([
  'search_failed',
  'llm_failed',
  'llm_output_invalid',
  'timeout',
  'canceled',
]);

// 항목 실패 → jobs.error.cause(06 FR-402). 외부 오류의 reason이 원인 분류 값이면 그대로 쓰고,
// 호출 타임아웃·스트림 무응답은 timeout, 그 밖의 외부 오류는 llm_failed다(D-722).
export function failureCauseOf(error: unknown): JobErrorCause | null {
  if (!(error instanceof ExternalError)) return null;
  if (CAUSES.has(error.reason)) return error.reason as JobErrorCause;
  if (error.reason === 'stream_stalled') return 'timeout';
  return 'llm_failed';
}

// 적용 항목 6종을 실행해 보고서 조립 입력(ItemOutcome)을 돌려준다. 비적용 항목은 실행하지 않는다(FR-401).
export async function runCopyrightItems(
  target: CopyrightTarget,
  { registry, signal, now, onItemStart, jobId, onLlmResult }: RunCopyrightItemsOptions,
): Promise<ItemOutcome[]> {
  const outcomes = new Map<CopyrightItemCode, ItemOutcome>();
  const applicable = (group: StageGroup) =>
    group.items.filter((code) => isItemApplicable(code, target));
  for (const group of [...SEQUENTIAL_STAGES, ...PARALLEL_STAGES]) {
    for (const code of group.items) {
      if (!isItemApplicable(code, target))
        outcomes.set(code, { itemCode: code, applicable: false });
    }
  }
  const total = COPYRIGHT_ITEM_CODES.filter((code) => isItemApplicable(code, target)).length;
  let done = 0;

  // 한 묶음이 실패하면 다른 묶음의 호출을 끊는다. 작업 신호가 끊기면 같이 끊긴다.
  const local = new AbortController();
  const itemSignal = AbortSignal.any([signal, local.signal]);

  const runItem = async (stage: CheckStage, code: CopyrightItemCode) => {
    signal.throwIfAborted();
    await onItemStart?.({ stage, item: code, done, total });
    const startedAt = now();
    try {
      const output = await registry.get(code).run(target, {
        signal: itemSignal,
        now,
        ...(jobId === undefined ? {} : { jobId }),
        ...(onLlmResult === undefined ? {} : { onLlmResult }),
      });
      outcomes.set(code, {
        itemCode: code,
        applicable: true,
        status: 'completed',
        startedAt,
        completedAt: now(),
        output,
      });
      done += 1;
    } catch (error) {
      // 작업 취소·마감은 원래 오류로 올려 작업 래퍼가 분류하게 한다.
      if (signal.aborted || error instanceof CheckIncompleteError) throw error;
      const cause = failureCauseOf(error);
      // 외부 오류가 아닌 예외(프로그래머 오류)는 그대로 올려 INTERNAL로 끝낸다. 보고서는 어느 쪽이든 없다.
      if (cause === null) throw error;
      throw new CheckIncompleteError(code, cause);
    }
  };

  const runGroup = async (group: StageGroup) => {
    // 인용·상표는 운영에서 1호출 공동 심사다(T-306). 항목 인터페이스는 항목별이라 묶음 안에서 순서대로 돈다.
    for (const code of applicable(group)) await runItem(group.stage, code);
  };

  for (const group of SEQUENTIAL_STAGES) await runGroup(group);

  // 먼저 실패한 묶음의 오류를 올린다. 나머지 묶음의 오류는 그 실패로 끊긴 결과다.
  const failures: unknown[] = [];
  await Promise.allSettled(
    PARALLEL_STAGES.map((group) =>
      runGroup(group).catch((error: unknown) => {
        if (failures.length === 0) local.abort('item_failed');
        failures.push(error);
      }),
    ),
  );
  if (failures.length > 0) throw failures[0];

  return [...outcomes.values()];
}
