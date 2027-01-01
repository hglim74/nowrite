import 'server-only';

// 프롬프트 캐시 블록 구성(09 9.1~9.3, D-123, D-386). 블록 A·B 문자열은 이 모듈의 함수만 만든다(09 9.2-1).
// 블록 안에는 시각·jobId·프로젝트 ID·사용자 지시문·회차 번호를 넣지 않는다(09 9.2-2). 입력 타입이 그런 필드를 받지 않는다.
import { DOCUMENT_TYPES, type DocumentType } from '@/db/schema/enums';

import type { CacheTtl, LlmContentBlock } from './client';
import type { GenreTemplateDef } from './genre-templates/types';
import { DOCUMENT_LABELS } from './prompts/document/templates';
import { header, PromptTemplateError, renderTemplate } from './prompts/render';
import { DEFAULT_SYSTEM_BLOCK_SOURCES, type SystemBlockSources } from './system-block-sources';

// API 규칙상 요청당 명시 중단점은 4개지만 이 설계는 system에 최대 2개만 쓴다(09 9.1).
export const MAX_CACHE_BREAKPOINTS = 2;

const BLOCK_SEPARATOR = '\n\n';

// 키 정렬을 고정한 JSON 직렬화(09 9.2-3). 배열 순서는 그대로 두고, undefined 속성은 JSON.stringify처럼 뺀다.
export function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, raw: unknown) => {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return raw;
    const proto = Object.getPrototypeOf(raw) as unknown;
    if (proto !== Object.prototype && proto !== null) return raw;
    const record = raw as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, record[key]]),
    );
  });
}

export type SystemBlockKind = 'generation' | 'review' | 'light';

// 블록 A_review에 붙는 장르 관용 요소 목록의 입력. 장르 템플릿 객체(10 8장)를 그대로 넘긴다(D-583).
export type ReviewGenreTemplate = Pick<
  GenreTemplateDef,
  'id' | 'label' | 'version' | 'conventionalElements'
>;

// 10 2.2 장르 관용 요소 머리표. 버전은 `wuxia@1`의 정수부만 쓴다(D-583).
const GENRE_CONVENTIONS_TEMPLATE =
  '[장르 관용 요소 · {{genreLabel}}@{{genreTemplateVersion}}]\n{{conventionalElements}}';

function renderGenreConventions(template: ReviewGenreTemplate): string {
  const match = /^[a-z_]+@(\d+)$/.exec(template.version);
  if (!match?.[1]) {
    throw new PromptTemplateError(`장르 템플릿 버전 형식이 아닙니다: ${template.version}`);
  }
  return renderTemplate(GENRE_CONVENTIONS_TEMPLATE, {
    genreLabel: template.label,
    genreTemplateVersion: match[1],
    conventionalElements: template.conventionalElements
      .map((element) => `- ${element.name}: ${element.description}`)
      .join('\n'),
  });
}

export interface BuildSystemAOptions {
  sources?: Readonly<SystemBlockSources>;
  // 생성 블록 TTL. 호출부가 resolveRoute(task, env).cacheTtl(LLM_GENERATION_CACHE_TTL)을 넘긴다
  generationCacheTtl?: CacheTtl;
}

// 고정 블록 A(system[0]). generation은 생성 TTL(기본 1h), review·light는 5m이다(09 9.1).
// genreTemplate은 review에서만 쓰고 다른 kind에서는 무시한다.
export function buildSystemA(
  kind: SystemBlockKind,
  genreTemplate?: ReviewGenreTemplate,
  options: BuildSystemAOptions = {},
): LlmContentBlock {
  const sources = options.sources ?? DEFAULT_SYSTEM_BLOCK_SOURCES;
  switch (kind) {
    case 'generation':
      return {
        text: [sources.generationRules, sources.writerRole].join(BLOCK_SEPARATOR),
        cache: options.generationCacheTtl ?? '1h',
      };
    case 'review': {
      const parts = [sources.reviewRules];
      if (genreTemplate) {
        parts.push(renderGenreConventions(genreTemplate));
      }
      return { text: parts.join(BLOCK_SEPARATOR), cache: '5m' };
    }
    case 'light':
      return { text: sources.lightRules, cache: '5m' };
  }
}

// 승인본 1건. 블록 B에 넣을 수 있는 필드만 받는다(09 9.2-2). content는 저장된 원문(또는 FR-221 발췌) 그대로다.
export interface ApprovedVersion {
  docType: DocumentType;
  versionNo: number;
  content: string;
}

export interface BuildDocBundleOptions {
  // 블록 A(생성)와 같은 TTL을 쓴다. 1h 블록이 5m 블록 뒤에 오지 않게 한다(09 9.1)
  cacheTtl?: CacheTtl;
}

const DOC_ORDER = new Map<DocumentType, number>(DOCUMENT_TYPES.map((type, index) => [type, index]));

// 문서 묶음 블록 B(system[1]). 02 3.1 의존 순서(①~⑥)로 정렬하고 문서마다 `### [{문서 라벨} · {docType}@v{n}]`
// 머리표를 붙인다(10 3.1, 09 7.1-6·9.2-2·4, D-727).
export function buildDocBundle(
  versions: readonly ApprovedVersion[],
  options: BuildDocBundleOptions = {},
): LlmContentBlock {
  if (versions.length === 0) throw new Error('[llm] buildDocBundle: 문서가 없습니다');
  const seen = new Set<DocumentType>();
  for (const version of versions) {
    if (seen.has(version.docType)) {
      throw new Error(`[llm] buildDocBundle: 같은 문서가 두 번 들어왔습니다: ${version.docType}`);
    }
    seen.add(version.docType);
  }
  const text = [...versions]
    .sort((a, b) => (DOC_ORDER.get(a.docType) ?? 0) - (DOC_ORDER.get(b.docType) ?? 0))
    .map(
      (version) =>
        `${header(DOCUMENT_LABELS[version.docType], `${version.docType}@v${String(version.versionNo)}`)}\n${version.content}`,
    )
    .join(BLOCK_SEPARATOR);
  return { text, cache: options.cacheTtl ?? '1h' };
}

export interface AnthropicTextBlock {
  type: 'text';
  text: string;
  cache_control?: { type: 'ephemeral'; ttl: CacheTtl };
}

// LlmContentBlock[] → Anthropic system 블록. 중단점이 2개를 넘거나 1h 블록이 5m 블록 뒤에 오면 throw한다(09 9.1).
export function toAnthropicSystem(blocks: readonly LlmContentBlock[]): AnthropicTextBlock[] {
  let breakpoints = 0;
  let seenShortTtl = false;
  return blocks.map((block) => {
    if (!block.cache) return { type: 'text', text: block.text };
    breakpoints += 1;
    if (breakpoints > MAX_CACHE_BREAKPOINTS) {
      throw new Error(`[llm] 캐시 중단점은 최대 ${String(MAX_CACHE_BREAKPOINTS)}개입니다`);
    }
    if (block.cache === '1h' && seenShortTtl) {
      throw new Error('[llm] 1h 캐시 블록은 5m 캐시 블록보다 앞에 있어야 합니다');
    }
    if (block.cache === '5m') seenShortTtl = true;
    return {
      type: 'text',
      text: block.text,
      cache_control: { type: 'ephemeral', ttl: block.cache },
    };
  });
}
