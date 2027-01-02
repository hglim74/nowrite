import 'server-only';

// 문서 생성 맥락(J1, 09 7.2, 10 3.1·3.6·3.8.1, D-55·D-128). 도메인이 읽어 준 원천(DocumentGenerationSource)으로
// system[블록 A, 블록 B?]와 messages[0](작업 지시 → 프로젝트 설정 → 추가 지시 또는 현재 버전 + 수정 지시)를 만든다.
// avoidReportId가 있으면 messages[0] 끝에 차단 회피 지시를 붙인다(09 7.2.1 항목 8).
// ⑤는 분할 범위마다 따로 만든다(09 7.2.3, buildOutlineSplitContext). 블록 A·B는 모든 분할에서 같다.
// 의존 문서는 승인본 전문을 넣고 축소하지 않는다. 입력이 상한을 넘으면 CONTEXT_TOO_LARGE로 끝낸다.
import type { DocumentType } from '@/db/schema/enums';
import { allowedCharRange } from '@/server/domain/project/schemas';
import {
  type DocumentGenerationPayload,
  type DocumentGenerationSource,
  type EpisodeRange,
  foreshadowingRowsFor,
  type OutlineArcPlan,
  outlineItemsInRange,
} from '@/server/domain/document';
import {
  buildDocBundle,
  buildSystemA,
  getGenreTemplate,
  renderAdditionalInstruction,
  renderAvoidBlock,
  renderDocumentInstruction,
  renderOutlineInstruction,
  renderOutlineReviseBlock,
  renderProjectSettings,
  renderReviseBlock,
  type SingleCallDocumentType,
} from '@/server/llm';
import type {
  CacheTtl,
  LlmClient,
  LlmContentBlock,
  LlmCountTokensRequest,
  LlmMessage,
} from '@/server/llm/client';

// 09 7.2.1 출력 max_tokens. ⑤ 분할 호출은 32,000이다.
export const DOCUMENT_MAX_OUTPUT_TOKENS = 64_000;
export const OUTLINE_MAX_OUTPUT_TOKENS = 32_000;

// 09 6.2 예상 글자 수 기본값(승인본이 없을 때). ⑤는 350 × 총 회차.
const DEFAULT_EXPECTED_CHARS: Readonly<Record<Exclude<DocumentType, 'episode_outline'>, number>> = {
  project_brief: 6_000,
  worldbuilding: 20_000,
  characters: 20_000,
  arc_structure: 15_000,
  style_guide: 8_000,
};

// CONTEXT_TOO_LARGE(09 5.8·7.2). 비재시도 실패다.
export class ContextTooLargeError extends Error {
  constructor(
    readonly inputTokens: number,
    readonly maxInputTokens: number,
  ) {
    super(`[context] 입력 ${String(inputTokens)} 토큰 > 상한 ${String(maxInputTokens)}`);
    this.name = 'ContextTooLargeError';
  }
}

export interface DocumentPromptParts {
  system: LlmContentBlock[];
  messages: LlmMessage[];
  // 맥락에 넣은 항목 머리표(09 7.1-6). 디버그 로그용
  manifest: string[];
}

export interface BuildDocumentContextOptions {
  // 블록 A·B TTL(resolveRoute('document_generation').cacheTtl, 09 9.1)
  cacheTtl?: CacheTtl;
}

export const isSingleCallDocument = (type: DocumentType): type is SingleCallDocumentType =>
  type !== 'episode_outline';

// 09 7.2.1 항목 1·2: 블록 A + 블록 B(직접 의존 승인본 전문)
function systemBlocks(source: DocumentGenerationSource, cacheTtl: CacheTtl, manifest: string[]) {
  const system: LlmContentBlock[] = [
    buildSystemA('generation', undefined, { generationCacheTtl: cacheTtl }),
  ];
  if (source.dependencies.length > 0) {
    system.push(
      buildDocBundle(
        source.dependencies.map(({ docType, versionNo, content }) => ({
          docType,
          versionNo,
          content,
        })),
        { cacheTtl },
      ),
    );
    for (const dep of source.dependencies)
      manifest.push(`${dep.docType}@v${String(dep.versionNo)}`);
  }
  return system;
}

// 09 7.2.1 항목 4
function projectSettingsBlock(
  source: DocumentGenerationSource,
  manifest: string[],
): LlmContentBlock {
  const { docType, project } = source;
  const allowed = allowedCharRange(
    project.charsPerEpisodeMin,
    project.charsPerEpisodeMax,
    project.lengthTolerance,
  );
  manifest.push(`project@rev${String(project.settingsRev)}`);
  return {
    text: renderProjectSettings(
      {
        settingsRev: project.settingsRev,
        genreLabel: getGenreTemplate(project.genreTemplate).label,
        keywords: project.keywords,
        forbiddenElements: project.forbiddenElements,
        totalEpisodes: project.totalEpisodes,
        charsPerEpisodeMin: project.charsPerEpisodeMin,
        charsPerEpisodeMax: project.charsPerEpisodeMax,
        allowedMin: allowed.min,
        allowedMax: allowed.max,
        ideaMemo: project.ideaMemo,
        beatTargets: null,
      },
      docType === 'project_brief' ? 'document_brief' : 'document',
    ),
  };
}

const requireRevise = (source: DocumentGenerationSource, payload: DocumentGenerationPayload) => {
  if (source.current === null || payload.instruction === null) {
    throw new Error('[context] revise에 현재 버전 또는 지시문이 없음');
  }
  return { current: source.current, instruction: payload.instruction };
};

// 09 7.2.1 항목 6
const additionalInstruction = (payload: DocumentGenerationPayload): LlmContentBlock[] =>
  payload.instruction !== null && payload.instruction.trim() !== ''
    ? [{ text: renderAdditionalInstruction(payload.instruction) }]
    : [];

// 09 7.2.1 항목 8(06 FR-462, D-89). 회피할 block 발견 사항이 없으면 넣지 않는다.
function avoidBlock(source: DocumentGenerationSource, manifest: string[]): LlmContentBlock[] {
  const avoid = source.avoidBlock;
  if (avoid === null || avoid.findings.length === 0) return [];
  manifest.push(`copyright_report:${avoid.reportId.slice(0, 8)}`);
  return [{ text: renderAvoidBlock({ reportId: avoid.reportId, findings: avoid.findings }) }];
}

// 09 7.2.1 항목 1~6·8(⑤ 제외). 재구성(항목 7)은 T-504 담당이 더한다.
export function buildDocumentContext(
  source: DocumentGenerationSource,
  payload: DocumentGenerationPayload,
  options: BuildDocumentContextOptions = {},
): DocumentPromptParts {
  const { docType, project } = source;
  if (!isSingleCallDocument(docType)) {
    throw new Error('[context] ⑤ 회차별 아웃라인은 buildOutlineSplitContext가 맡는다');
  }
  const manifest: string[] = [];
  const system = systemBlocks(source, options.cacheTtl ?? '1h', manifest);
  const blocks: LlmContentBlock[] = [
    {
      text: renderDocumentInstruction(docType, {
        genre: project.genreTemplate,
        totalEpisodes: project.totalEpisodes,
        fixedTitle: project.fixedTitle,
      }),
    },
    projectSettingsBlock(source, manifest),
  ];

  if (payload.mode === 'revise') {
    const { current, instruction } = requireRevise(source, payload);
    blocks.push({
      text: renderReviseBlock({
        docType,
        currentVersionNo: current.versionNo,
        currentContent: current.content,
        instruction,
      }),
    });
    manifest.push(`${docType}@v${String(current.versionNo)}`);
  } else {
    blocks.push(...additionalInstruction(payload));
  }
  blocks.push(...avoidBlock(source, manifest));

  return { system, messages: [{ role: 'user', content: blocks }], manifest };
}

export interface OutlineSplitInput {
  range: EpisodeRange;
  // 직전 분할의 마지막 항목(첫 분할이면 null, 09 7.2.3-3)
  prevItems: string | null;
  // 블록 B ④ 파싱 결과(범위 떡밥 행)
  plan: OutlineArcPlan;
}

// 09 7.2.3·10 3.6 ⑤ 분할 호출 1회의 맥락. 블록 A·B·프로젝트 설정은 모든 분할에서 같다.
// revise는 현재 버전 중 이 범위 항목만 싣는다(D-728).
export function buildOutlineSplitContext(
  source: DocumentGenerationSource,
  payload: DocumentGenerationPayload,
  { range, prevItems, plan }: OutlineSplitInput,
  options: BuildDocumentContextOptions = {},
): DocumentPromptParts {
  if (source.docType !== 'episode_outline') {
    throw new Error('[context] 분할 맥락은 ⑤ 회차별 아웃라인 전용');
  }
  const manifest: string[] = [];
  const system = systemBlocks(source, options.cacheTtl ?? '1h', manifest);
  const blocks: LlmContentBlock[] = [
    {
      text: renderOutlineInstruction({
        genre: source.project.genreTemplate,
        range,
        foreshadowingRows: foreshadowingRowsFor(plan.foreshadowing, range),
        prevItems,
      }),
    },
    projectSettingsBlock(source, manifest),
  ];
  manifest.push(`range@${String(range.from)}-${String(range.to)}`);

  if (payload.mode === 'revise') {
    const { current, instruction } = requireRevise(source, payload);
    blocks.push({
      text: renderOutlineReviseBlock({
        currentVersionNo: current.versionNo,
        currentContent: outlineItemsInRange(current.content, range),
        range,
        instruction,
      }),
    });
    manifest.push(`episode_outline@v${String(current.versionNo)}`);
  } else {
    blocks.push(...additionalInstruction(payload));
  }
  blocks.push(...avoidBlock(source, manifest));

  return { system, messages: [{ role: 'user', content: blocks }], manifest };
}

// 09 7.1-7: 실제 요청과 같은 system·messages로 잰다. 상한을 넘으면 ContextTooLargeError(D-128).
export async function measureDocumentContext(
  client: LlmClient,
  parts: DocumentPromptParts,
  { maxInputTokens, signal }: { maxInputTokens: number; signal: AbortSignal },
): Promise<number> {
  const req: LlmCountTokensRequest = {
    task: 'document_generation',
    system: parts.system,
    messages: parts.messages,
  };
  const tokens = await client.countTokens(req, signal);
  if (tokens > maxInputTokens) throw new ContextTooLargeError(tokens, maxInputTokens);
  return tokens;
}

// 09 6.2 J1 예상 글자 수: 같은 문서 최근 승인본 글자 수, 없으면 문서 종류별 기본값.
export function expectedDocumentChars(source: DocumentGenerationSource): number {
  if (source.approvedCharCount !== null && source.approvedCharCount > 0) {
    return source.approvedCharCount;
  }
  return source.docType === 'episode_outline'
    ? 350 * source.project.totalEpisodes
    : DEFAULT_EXPECTED_CHARS[source.docType];
}
