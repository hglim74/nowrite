import 'server-only';

// 문서 생성 맥락(J1, 09 7.2, 10 3.1·3.8.1, D-55·D-128). 도메인이 읽어 준 원천(DocumentGenerationSource)으로
// system[블록 A, 블록 B?]와 messages[0](작업 지시 → 프로젝트 설정 → 추가 지시 또는 현재 버전 + 수정 지시)를 만든다.
// 의존 문서는 승인본 전문을 넣고 축소하지 않는다. 입력이 상한을 넘으면 CONTEXT_TOO_LARGE로 끝낸다.
import type { DocumentType } from '@/db/schema/enums';
import { allowedCharRange } from '@/server/domain/project/schemas';
import type { DocumentGenerationPayload, DocumentGenerationSource } from '@/server/domain/document';
import {
  buildDocBundle,
  buildSystemA,
  getGenreTemplate,
  renderAdditionalInstruction,
  renderDocumentInstruction,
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

// 09 7.2.1 출력 max_tokens(⑤ 분할 호출은 32,000, T-206 B)
export const DOCUMENT_MAX_OUTPUT_TOKENS = 64_000;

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

// 09 7.2.1 항목 1~6. ⑤(분할)와 재구성·차단 회피(항목 7·8)는 T-206 B·T-504·FR-462 담당이 더한다.
export function buildDocumentContext(
  source: DocumentGenerationSource,
  payload: DocumentGenerationPayload,
  options: BuildDocumentContextOptions = {},
): DocumentPromptParts {
  const { docType, project } = source;
  if (!isSingleCallDocument(docType)) {
    throw new Error('[context] ⑤ 회차별 아웃라인은 분할 생성 경로가 맡는다(T-206 B)');
  }
  const genre = getGenreTemplate(project.genreTemplate);
  const cacheTtl = options.cacheTtl ?? '1h';

  const system: LlmContentBlock[] = [
    buildSystemA('generation', undefined, { generationCacheTtl: cacheTtl }),
  ];
  const manifest: string[] = [];
  if (source.dependencies.length > 0) {
    system.push(
      buildDocBundle(
        source.dependencies.map(({ docType: type, versionNo, content }) => ({
          docType: type,
          versionNo,
          content,
        })),
        { cacheTtl },
      ),
    );
    for (const dep of source.dependencies)
      manifest.push(`${dep.docType}@v${String(dep.versionNo)}`);
  }

  const allowed = allowedCharRange(
    project.charsPerEpisodeMin,
    project.charsPerEpisodeMax,
    project.lengthTolerance,
  );
  const blocks: LlmContentBlock[] = [
    {
      text: renderDocumentInstruction(docType, {
        genre: project.genreTemplate,
        totalEpisodes: project.totalEpisodes,
        fixedTitle: project.fixedTitle,
      }),
    },
    {
      text: renderProjectSettings(
        {
          settingsRev: project.settingsRev,
          genreLabel: genre.label,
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
    },
  ];
  manifest.push(`project@rev${String(project.settingsRev)}`);

  if (payload.mode === 'revise') {
    if (source.current === null || payload.instruction === null) {
      throw new Error('[context] revise에 현재 버전 또는 지시문이 없음');
    }
    blocks.push({
      text: renderReviseBlock({
        docType,
        currentVersionNo: source.current.versionNo,
        currentContent: source.current.content,
        instruction: payload.instruction,
      }),
    });
    manifest.push(`${docType}@v${String(source.current.versionNo)}`);
  } else if (payload.instruction !== null && payload.instruction.trim() !== '') {
    blocks.push({ text: renderAdditionalInstruction(payload.instruction) });
  }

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
