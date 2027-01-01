import { describe, expect, it } from 'vitest';

import {
  type ApprovedVersion,
  buildDocBundle,
  buildSystemA,
  stableStringify,
  toAnthropicSystem,
} from '@/server/llm/caching';
import { ROMANCE_FANTASY as ROMANCE } from '@/server/llm/genre-templates/romance-fantasy';
import { WUXIA } from '@/server/llm/genre-templates/wuxia';
import { COPYRIGHT_RULES_KO } from '@/server/llm/prompts/shared/copyright-rules.ko';
import { LIGHT_RULES_KO } from '@/server/llm/prompts/shared/light-rules.ko';
import { REVIEW_RULES_KO } from '@/server/llm/prompts/shared/review-rules.ko';
import { WRITER_ROLE_KO } from '@/server/llm/prompts/shared/writer-role.ko';
import { PromptTemplateError } from '@/server/llm/prompts/render';
import { DEFAULT_SYSTEM_BLOCK_SOURCES } from '@/server/llm/system-block-sources';

const VERSIONS: ApprovedVersion[] = [
  { docType: 'project_brief', versionNo: 3, content: '기획안 본문\n  공백 유지  ' },
  { docType: 'worldbuilding', versionNo: 1, content: '세계관 본문' },
  { docType: 'characters', versionNo: 2, content: '인물 본문' },
];

describe('stableStringify', () => {
  it('NFR-205: 키 순서가 달라도 결과가 같다(09 9.2-3)', () => {
    const a = { b: 1, a: { d: [1, { z: 1, y: 2 }], c: 'x' } };
    const b = { a: { c: 'x', d: [1, { y: 2, z: 1 }] }, b: 1 };
    expect(stableStringify(a)).toBe(stableStringify(b));
    expect(stableStringify(a)).toBe('{"a":{"c":"x","d":[1,{"y":2,"z":1}]},"b":1}');
  });

  it('NFR-205: 배열 순서는 그대로 두고 undefined 속성은 뺀다', () => {
    expect(stableStringify({ list: [3, 1, 2], skip: undefined })).toBe('{"list":[3,1,2]}');
  });
});

describe('buildSystemA', () => {
  it('NFR-205: 같은 입력이면 블록 A 바이트가 같다', () => {
    for (const kind of ['generation', 'review', 'light'] as const) {
      expect(buildSystemA(kind, ROMANCE)).toEqual(buildSystemA(kind, ROMANCE));
    }
  });

  it('NFR-205: generation은 저작권 고정 규칙 + 작가 역할이고 기본 TTL은 1h다(D-123)', () => {
    const block = buildSystemA('generation');
    expect(block.cache).toBe('1h');
    expect(block.text).toContain(DEFAULT_SYSTEM_BLOCK_SOURCES.generationRules);
    expect(block.text).toContain(DEFAULT_SYSTEM_BLOCK_SOURCES.writerRole);
    expect(block.text.indexOf(DEFAULT_SYSTEM_BLOCK_SOURCES.generationRules)).toBeLessThan(
      block.text.indexOf(DEFAULT_SYSTEM_BLOCK_SOURCES.writerRole),
    );
  });

  it('NFR-205: generation TTL은 넘긴 생성 TTL(LLM_GENERATION_CACHE_TTL)을 따른다', () => {
    expect(buildSystemA('generation', undefined, { generationCacheTtl: '5m' }).cache).toBe('5m');
  });

  it('NFR-205: review·light는 5m이고 generation 블록과 다르다', () => {
    const review = buildSystemA('review', ROMANCE);
    const light = buildSystemA('light');
    expect(review.cache).toBe('5m');
    expect(light.cache).toBe('5m');
    expect(review.text).not.toBe(buildSystemA('generation').text);
    expect(light.text).toBe(DEFAULT_SYSTEM_BLOCK_SOURCES.lightRules);
  });

  it('NFR-205: 장르가 다르면 A_review가 다르고 같은 장르끼리는 같다(09 9.3)', () => {
    expect(buildSystemA('review', ROMANCE).text).not.toBe(buildSystemA('review', WUXIA).text);
    // 객체가 달라도 내용이 같으면 바이트가 같다
    const copy = { ...ROMANCE, conventionalElements: [...ROMANCE.conventionalElements] };
    expect(buildSystemA('review', copy).text).toBe(buildSystemA('review', ROMANCE).text);
  });

  it('NFR-205: 장르 템플릿 버전이 바뀌면 A_review가 바뀐다', () => {
    expect(buildSystemA('review', { ...ROMANCE, version: 'romance_fantasy@3' }).text).not.toBe(
      buildSystemA('review', ROMANCE).text,
    );
  });

  it('FR-413: 기본 블록 출처는 prompts/shared 원문 상수다(D-582)', () => {
    expect(DEFAULT_SYSTEM_BLOCK_SOURCES).toEqual({
      generationRules: COPYRIGHT_RULES_KO,
      writerRole: WRITER_ROLE_KO,
      reviewRules: REVIEW_RULES_KO,
      lightRules: LIGHT_RULES_KO,
    });
    expect(buildSystemA('generation').text).toBe(`${COPYRIGHT_RULES_KO}\n\n${WRITER_ROLE_KO}`);
  });

  it('FR-430: A_review는 심사 공통 규칙 + 10 2.2 장르 관용 요소 목록(템플릿 배열 순서)이다(D-583)', () => {
    const text = buildSystemA('review', WUXIA).text;
    const lines = WUXIA.conventionalElements.map((e) => `- ${e.name}: ${e.description}`);
    expect(text).toBe(
      `${REVIEW_RULES_KO}\n\n[장르 관용 요소 · ${WUXIA.label}@2]\n${lines.join('\n')}`,
    );
  });

  it('FR-430: 장르 없이 부르면 A_review는 심사 공통 규칙만이다', () => {
    expect(buildSystemA('review').text).toBe(REVIEW_RULES_KO);
  });

  it('FR-430: 장르 템플릿 버전 형식이 틀리면 throw한다', () => {
    expect(() => buildSystemA('review', { ...ROMANCE, version: '1' })).toThrow(PromptTemplateError);
  });

  it('NFR-205: 블록 출처(PROMPT_VERSION 대상 원문)가 바뀌면 블록 A가 바뀐다', () => {
    const sources = { ...DEFAULT_SYSTEM_BLOCK_SOURCES, writerRole: '바뀐 작가 역할' };
    expect(buildSystemA('generation', undefined, { sources }).text).not.toBe(
      buildSystemA('generation').text,
    );
  });

  it('NFR-205: generation·light는 장르 인자를 무시한다', () => {
    expect(buildSystemA('generation', ROMANCE)).toEqual(buildSystemA('generation'));
    expect(buildSystemA('light', WUXIA)).toEqual(buildSystemA('light'));
  });
});

describe('buildDocBundle', () => {
  it('NFR-205: 버전 입력 순서가 바뀌어도 결과가 같고 02 3.1 의존 순서로 정렬된다', () => {
    const forward = buildDocBundle(VERSIONS);
    const reversed = buildDocBundle([...VERSIONS].reverse());
    expect(reversed).toEqual(forward);
    expect(forward.text).toBe(
      '### [작품 기획서 · project_brief@v3]\n기획안 본문\n  공백 유지  \n\n### [세계관 설정 · worldbuilding@v1]\n세계관 본문\n\n### [인물 설정 · characters@v2]\n인물 본문',
    );
    expect(forward.cache).toBe('1h');
  });

  it('NFR-205: 의존 문서가 재승인되면(versionNo 변경) 블록 B가 바뀐다', () => {
    const reapproved = VERSIONS.map((v) =>
      v.docType === 'worldbuilding' ? { ...v, versionNo: 2 } : v,
    );
    expect(buildDocBundle(reapproved).text).not.toBe(buildDocBundle(VERSIONS).text);
  });

  it('NFR-205: TTL을 생성 TTL에 맞출 수 있다', () => {
    expect(buildDocBundle(VERSIONS, { cacheTtl: '5m' }).cache).toBe('5m');
  });

  it('NFR-205: 빈 목록이나 같은 문서 중복은 throw한다', () => {
    expect(() => buildDocBundle([])).toThrow();
    expect(() => buildDocBundle([VERSIONS[0]!, { ...VERSIONS[0]!, versionNo: 4 }])).toThrow(
      /project_brief/,
    );
  });
});

describe('toAnthropicSystem', () => {
  it('NFR-205: cache 표지를 cache_control ephemeral + ttl로 바꾼다', () => {
    expect(
      toAnthropicSystem([buildSystemA('generation'), buildDocBundle(VERSIONS), { text: 'x' }]),
    ).toEqual([
      {
        type: 'text',
        text: buildSystemA('generation').text,
        cache_control: { type: 'ephemeral', ttl: '1h' },
      },
      {
        type: 'text',
        text: buildDocBundle(VERSIONS).text,
        cache_control: { type: 'ephemeral', ttl: '1h' },
      },
      { type: 'text', text: 'x' },
    ]);
  });

  it('NFR-205: cache가 false·생략이면 cache_control이 없다', () => {
    expect(toAnthropicSystem([{ text: 'a', cache: false }, { text: 'b' }])).toEqual([
      { type: 'text', text: 'a' },
      { type: 'text', text: 'b' },
    ]);
  });

  it('NFR-205: 1h 블록이 5m 블록 뒤에 오면 throw한다(09 9.1)', () => {
    expect(() =>
      toAnthropicSystem([
        { text: 'a', cache: '5m' },
        { text: 'b', cache: '1h' },
      ]),
    ).toThrow(/1h/);
    expect(() =>
      toAnthropicSystem([
        { text: 'a', cache: '1h' },
        { text: 'b', cache: '5m' },
      ]),
    ).not.toThrow();
  });

  it('NFR-205: 중단점이 2개를 넘으면 throw한다', () => {
    expect(() =>
      toAnthropicSystem([
        { text: 'a', cache: '1h' },
        { text: 'b', cache: '1h' },
        { text: 'c', cache: '5m' },
      ]),
    ).toThrow(/최대 2개/);
  });
});
