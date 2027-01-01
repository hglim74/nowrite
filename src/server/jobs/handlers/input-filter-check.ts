import 'server-only';

// 입력 필터 L1+L2 실행(06 FR-410·411, 09 1.8, 10 5.3). J7(프로젝트 입력)과 생성 작업(J1~J4) 첫 단계가 같이 쓴다.
// L1은 도메인 순수 함수, L2는 P-IF 1회 호출(일시 오류 재시도는 호출자가 감싼 client, 출력 검증 재요청 2회)이다.
// L2가 최종 실패하면 ExternalError를 그대로 던진다. 생성 작업은 l2_failed로 기록하고, J7은 작업 실패로 끝낸다.
import type { DbOrTx } from '@/db/client';
import type { InputFilterFinding, InputFilterResult } from '@/db/schema/json-types';
import {
  buildInputFilterResult,
  detectL1Inputs,
  findProjectInputFindings,
  type InputFilterInput,
  l2Findings,
  loadProjectInputsByRev,
  mergeFindings,
  nonEmptyInputs,
} from '@/server/domain/copyright';
import type { DocumentGenerationPayload, DocumentGenerationSource } from '@/server/domain/document';
import { err, ok } from '@/lib/result';
import { ExternalError } from '@/server/errors';
import {
  buildSystemA,
  generateValidated,
  type OutputParser,
  type OutputViolation,
  PROMPT_VERSION,
  renderInputFilterInstruction,
} from '@/server/llm';
import type { LlmClient, LlmResult } from '@/server/llm/client';
import { InputFilterOutput } from '@/server/llm/output-schemas/check';

// 10 1.2 P-IF max_tokens
export const INPUT_FILTER_MAX_TOKENS = 4_000;

// 10 5.3 InputFilterOutput 검증. 구조화 출력의 parsed가 없으면 텍스트를 JSON으로 읽는다.
export const inputFilterOutputParser: OutputParser<InputFilterOutput> = (result) => {
  let raw: unknown = result.parsed;
  if (raw === undefined) {
    try {
      raw = JSON.parse(result.text) as unknown;
    } catch {
      return err([{ code: 'json_invalid', message: '출력이 JSON 객체가 아닙니다.' }]);
    }
  }
  const parsed = InputFilterOutput.safeParse(raw);
  if (parsed.success) return ok(parsed.data);
  return err(
    parsed.error.issues.map((issue): OutputViolation => ({
      code: 'schema',
      path: issue.path.join('.'),
      message: `${issue.path.join('.') || '(루트)'}: ${issue.message}`,
    })),
  );
};

export interface InputFilterCheckOptions {
  // withRetry로 감싼 클라이언트
  client: LlmClient;
  signal: AbortSignal;
  jobId: string;
  logger: { debug(obj: object, msg?: string): void; info(obj: object, msg?: string): void };
  onResult?: (result: LlmResult) => void;
}

export interface InputFilterCheckOutput {
  l1: InputFilterFinding[];
  // L1 + L2 병합(같은 구간·kind는 L1 우선). L2를 부르지 않았으면 l1과 같다
  findings: InputFilterFinding[];
  // L2 응답 모델. 검사할 입력이 없어 부르지 않았으면 null
  model: string | null;
}

// 공백뿐인 입력은 건너뛰고, 검사할 입력이 없으면 L2를 부르지 않는다.
export async function checkInputFilter(
  inputs: readonly InputFilterInput[],
  { client, signal, jobId, logger, onResult }: InputFilterCheckOptions,
): Promise<InputFilterCheckOutput> {
  const targets = nonEmptyInputs(inputs);
  const l1 = detectL1Inputs(targets);
  if (targets.length === 0) return { l1: l1.findings, findings: l1.findings, model: null };
  const generated = await generateValidated(
    client,
    {
      task: 'input_filter',
      system: [buildSystemA('light')],
      messages: [
        {
          role: 'user',
          content: [
            {
              text: renderInputFilterInstruction({
                inputs: targets.map((input) => ({ field: input.field, text: input.text })),
                hints: l1.hints.map(({ patternId, quote, target }) => ({
                  patternId,
                  quote,
                  target,
                })),
              }),
            },
          ],
        },
      ],
      maxTokens: INPUT_FILTER_MAX_TOKENS,
      outputSchema: { name: 'InputFilterOutput', schema: InputFilterOutput },
      signal,
      meta: { jobId, attempt: 1, purpose: 'initial', promptVersion: PROMPT_VERSION },
    },
    inputFilterOutputParser,
    { logger, ...(onResult === undefined ? {} : { onResult }) },
  );
  const { findings: items, notes } = generated.value;
  // 10 1.4.3: 경량 호출 메모는 화면에 보이지 않고 debug 로그에만 남긴다.
  if (notes.length > 0) logger.debug({ event: 'llm.notes', jobId, task: 'input_filter', notes });
  const findings = mergeFindings(l1.findings, l2Findings(targets, items));
  // 10 9.3-1 사전 수시 추가 후보 집계: 사전에 없는 작품·캐릭터 이름(L1과 합쳐지지 않은 L2 발견)
  for (const f of findings) {
    if (
      f.detector === 'l2_llm' &&
      (f.kind === 'existing_work' || f.kind === 'existing_character')
    ) {
      logger.info({ event: 'input_filter.l2_finding', jobId, kind: f.kind, name: f.name });
    }
  }
  return { l1: l1.findings, findings, model: generated.result.model };
}

// 생성 작업의 L2 최종 실패 판별(06 FR-411). 취소·마감은 l2_failed가 아니라 작업 실패다.
export const isL2Failure = (error: unknown, signal: AbortSignal): error is ExternalError =>
  !signal.aborted && error instanceof ExternalError;

export interface InstructionFilterOptions extends Omit<InputFilterCheckOptions, 'client'> {
  db: DbOrTx;
  ownerId: string;
  projectId: string;
  now: () => Date;
}

// 생성 작업 첫 단계 지시문 입력 필터(06 FR-411, 09 1.2). 지시문이 비어 있고 ①이 아니면 null(06 FR-401 ※1).
// ①은 프로젝트 입력도 함께 본다: 같은 settings_rev로 완료된 project_input 보고서가 있으면 그 발견 사항을 복사하고
// (지시문이 없으면 origin = project_input), 없으면 입력 4필드를 지시문과 같이 L1+L2로 검사한다.
export async function runInstructionFilter(
  client: LlmClient,
  source: Pick<DocumentGenerationSource, 'docType' | 'project'>,
  payload: Pick<DocumentGenerationPayload, 'instruction'>,
  options: InstructionFilterOptions,
): Promise<InputFilterResult | null> {
  const { db, ownerId, projectId, signal, now } = options;
  const instruction: InputFilterInput[] =
    payload.instruction === null || payload.instruction.trim() === ''
      ? []
      : [{ field: null, text: payload.instruction }];
  let copied: InputFilterFinding[] | null = null;
  let projectInputs: InputFilterInput[] = [];
  if (source.docType === 'project_brief') {
    const rev = source.project.settingsRev;
    const report = await findProjectInputFindings(db, ownerId, projectId, rev);
    if (report !== null) copied = report.findings;
    else projectInputs = (await loadProjectInputsByRev(db, ownerId, projectId, rev)) ?? [];
  }
  const inputs = [...instruction, ...projectInputs];
  if (inputs.length === 0 && copied === null) return null;
  const result = (
    findings: InputFilterFinding[],
    status: InputFilterResult['status'],
    model: string | null,
  ) =>
    buildInputFilterResult({
      findings: [...(copied ?? []), ...findings],
      status,
      model,
      checkedAt: now(),
      origin: inputs.length === 0 ? 'project_input' : 'version_input',
      promptVersion: PROMPT_VERSION,
    });
  if (nonEmptyInputs(inputs).length === 0) return result([], 'completed', null);
  try {
    const checked = await checkInputFilter(inputs, { ...options, client });
    return result(checked.findings, 'completed', checked.model);
  } catch (error) {
    if (!isL2Failure(error, signal)) throw error;
    return result(detectL1Inputs(inputs).findings, 'l2_failed', null);
  }
}
