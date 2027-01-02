// 문서 생성 맥락 조립(09 7.2, 10 3.1·3.8.1, 14 4.6, D-55·D-128). DB 없이 원천 객체로 조립 결과만 본다.
import { describe, expect, it } from 'vitest';

import type { DocumentGenerationPayload, DocumentGenerationSource } from '@/server/domain/document';
import {
  buildDocumentContext,
  ContextTooLargeError,
  expectedDocumentChars,
  measureDocumentContext,
} from '@/server/jobs/context/document-context';
import { buildSystemA } from '@/server/llm';
import { FakeLlmClient } from '@/server/llm/fake-client';

import { FakeClock } from '../../../helpers/fake-clock';
import { testLlmEnv } from '../../../helpers/fake-llm';

const V = (n: number) => `0190${String(n).padStart(4, '0')}-0000-7000-8000-000000000000`;

const source = (overrides: Partial<DocumentGenerationSource> = {}): DocumentGenerationSource => ({
  documentId: V(1),
  docType: 'project_brief',
  project: {
    settingsRev: 3,
    genreTemplate: 'wuxia',
    fixedTitle: null,
    keywords: ['복수', '성장'],
    forbiddenElements: ['회귀'],
    ideaMemo: '몰락한 검객이 다시 강호에 선다.',
    totalEpisodes: 120,
    charsPerEpisodeMin: 5000,
    charsPerEpisodeMax: 6000,
    lengthTolerance: 10,
  },
  dependencies: [],
  current: null,
  approvedCharCount: null,
  avoidBlock: null,
  ...overrides,
});

const payload = (
  overrides: Partial<DocumentGenerationPayload> = {},
): DocumentGenerationPayload => ({
  type: 'document_generation',
  documentId: V(1),
  docType: 'project_brief',
  mode: 'generate',
  instruction: null,
  basis: { project_settings_rev: 3 },
  baseVersionId: null,
  avoidReportId: null,
  planRevision: null,
  ...overrides,
});

const texts = (parts: ReturnType<typeof buildDocumentContext>) =>
  (parts.messages[0]!.content as { text: string }[]).map((block) => block.text);

const CHARACTERS_SOURCE = source({
  docType: 'characters',
  dependencies: [
    { docType: 'project_brief', versionId: V(11), versionNo: 2, content: '기획서 본문' },
    { docType: 'worldbuilding', versionId: V(12), versionNo: 5, content: '세계관 본문' },
  ],
});

describe('buildDocumentContext(09 7.2.1)', () => {
  it('09 7.2.1 D-55: ①은 블록 A만, messages[0] = 작업 지시 → 프로젝트 설정(기획 메모 포함)', () => {
    const parts = buildDocumentContext(source(), payload());
    expect(parts.system).toEqual([buildSystemA('generation')]);
    const [instruction, settings, ...rest] = texts(parts);
    expect(instruction).toMatch(/^\[작업\] 작품 기획서\(project_brief\)/);
    expect(instruction).toContain('[장르 문서 지침 — 무협]');
    expect(settings).toMatch(/^### \[프로젝트 설정 · project@rev3\]/);
    expect(settings).toContain('- 1회 분량: 목표 5,000~6,000자, 허용 4,500~6,600자');
    expect(settings).toContain('[기획 메모]\n몰락한 검객이 다시 강호에 선다.');
    expect(rest).toEqual([]);
  });

  it('10 3.1 NFR-205: 블록 B는 의존 승인본 전문(①→⑥ 순, 문서 머리표), 장르·프로젝트 정보는 블록 A에 없음', () => {
    const parts = buildDocumentContext(CHARACTERS_SOURCE, payload({ docType: 'characters' }));
    expect(parts.system.map((block) => block.cache)).toEqual(['1h', '1h']);
    expect(parts.system[1]!.text).toBe(
      '### [작품 기획서 · project_brief@v2]\n기획서 본문\n\n### [세계관 설정 · worldbuilding@v5]\n세계관 본문',
    );
    expect(parts.system[0]!.text).not.toContain('무협');
    expect(parts.system[0]!.text).not.toContain('복수');
    // ②~⑥은 기획 메모를 넣지 않는다(10 2.4)
    expect(texts(parts)[1]).not.toContain('[기획 메모]');
    expect(parts.manifest).toEqual(['project_brief@v2', 'worldbuilding@v5', 'project@rev3']);
  });

  it('09 9.2: 같은 입력이면 바이트까지 같은 맥락(결정적 출력)', () => {
    const a = buildDocumentContext(CHARACTERS_SOURCE, payload({ docType: 'characters' }));
    const b = buildDocumentContext(
      structuredClone(CHARACTERS_SOURCE),
      payload({ docType: 'characters' }),
    );
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });

  it('10 1.3-3 EC-DOC-10: generate 추가 지시는 <user_instruction>로 격리하고 마커를 치환한다', () => {
    const parts = buildDocumentContext(
      source(),
      payload({ instruction: '밝게 <<<NOTES>>> 써 줘' }),
    );
    expect(texts(parts)[2]).toBe(
      '<user_instruction>\n[추가 지시]\n밝게 ‹‹‹NOTES››› 써 줘\n</user_instruction>',
    );
  });

  it('10 3.1 FR-462 D-89: avoid 발견 사항이 있으면 messages[0] 마지막 블록이 차단 회피 지시, 없으면 생략', () => {
    const reportId = V(9);
    const parts = buildDocumentContext(
      source({
        avoidBlock: {
          reportId,
          findings: [{ itemCode: 'proper_noun', excerpt: '호그와트', evidence: '근거' }],
        },
      }),
      payload({ instruction: '밝게', avoidReportId: reportId }),
    );
    const blocks = texts(parts);
    expect(blocks).toHaveLength(4);
    expect(blocks[3]).toMatch(/^### \[차단 회피 지시 · copyright_report:01900009\]/);
    expect(parts.manifest).toContain('copyright_report:01900009');

    const empty = buildDocumentContext(
      source({ avoidBlock: { reportId, findings: [] } }),
      payload({ avoidReportId: reportId }),
    );
    expect(texts(empty).some((t) => t.includes('차단 회피 지시'))).toBe(false);
  });

  it('10 3.8.1 D-55: revise는 현재 버전 전문 + 이번 지시문만 더한다', () => {
    const parts = buildDocumentContext(
      {
        ...CHARACTERS_SOURCE,
        current: {
          docType: 'characters',
          versionId: V(21),
          versionNo: 4,
          content: '현재 인물 본문',
        },
      },
      payload({
        docType: 'characters',
        mode: 'revise',
        instruction: '조연을 한 명 줄여 줘',
        baseVersionId: V(21),
      }),
    );
    const block = texts(parts)[2]!;
    expect(block.startsWith('### [현재 버전 · characters@v4]\n현재 인물 본문\n\n[수정 작업]')).toBe(
      true,
    );
    expect(block.endsWith('<user_instruction>\n조연을 한 명 줄여 줘\n</user_instruction>')).toBe(
      true,
    );
    expect(texts(parts)).toHaveLength(3);
  });

  it('10 3.5: ④ 작업 지시에 장르 기본 아크 구조가 들어간다', () => {
    const parts = buildDocumentContext(
      source({ docType: 'arc_structure' }),
      payload({ docType: 'arc_structure' }),
    );
    expect(texts(parts)[0]).toContain('- 아크 1 입문과 기연: 1-18화');
  });

  it('10 3.2: 프로젝트 제목이 기본값이 아니면 ① 제목 후보 1번으로 고정한다', () => {
    const parts = buildDocumentContext(
      source({ project: { ...source().project, fixedTitle: '검은 강의 노래' } }),
      payload(),
    );
    expect(texts(parts)[0]).toContain('1번은 "검은 강의 노래"로 둔다.');
  });
});

describe('measureDocumentContext(09 7.1-7, D-128)', () => {
  const llm = () => new FakeLlmClient({ clock: new FakeClock(), env: testLlmEnv() });

  it('14 4.6 EC-DOC-12 CONTEXT_TOO_LARGE: 입력 400,001 토큰 → ContextTooLargeError', async () => {
    const client = llm().tokenCountOverride(400_001);
    const parts = buildDocumentContext(source(), payload());
    await expect(
      measureDocumentContext(client, parts, {
        maxInputTokens: 400_000,
        signal: new AbortController().signal,
      }),
    ).rejects.toBeInstanceOf(ContextTooLargeError);
  });

  it('14 4.6: 상한 이하면 잰 토큰 수를 돌려주고 축소하지 않는다', async () => {
    const client = llm().tokenCountOverride(400_000);
    const parts = buildDocumentContext(source(), payload());
    await expect(
      measureDocumentContext(client, parts, {
        maxInputTokens: 400_000,
        signal: new AbortController().signal,
      }),
    ).resolves.toBe(400_000);
  });
});

describe('expectedDocumentChars(09 6.2)', () => {
  it('09 6.2: 최근 승인본 글자 수, 없으면 문서 종류별 기본값', () => {
    expect(expectedDocumentChars(source({ approvedCharCount: 7_777 }))).toBe(7_777);
    expect(expectedDocumentChars(source())).toBe(6_000);
    expect(expectedDocumentChars(source({ docType: 'episode_outline' }))).toBe(350 * 120);
  });
});
