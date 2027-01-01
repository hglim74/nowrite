// 임베딩 청크 분할(07 5.7·5.12, D-100). 600자 이하·원문 오프셋·섹션 경로를 확인한다.
import { describe, expect, it } from 'vitest';

import { EMBEDDING_CHUNK_MAX_CHARS, splitMarkdownChunks, splitTextChunks } from '@/lib/text-chunks';

const sentence = (n: number) => `${'가'.repeat(n - 2)}다.`;

// 청크 content가 원문 [start, end) 코드포인트 구간과 같은지 본다.
const expectOffsets = (text: string, chunks: { start: number; end: number; content: string }[]) => {
  const cps = Array.from(text);
  for (const chunk of chunks) {
    expect(cps.slice(chunk.start, chunk.end).join('')).toBe(chunk.content);
  }
};

describe('splitTextChunks(D-100)', () => {
  it('T-209 D-100 600자 이하 구간은 앞뒤 공백을 뺀 청크 1개', () => {
    const text = `  ${sentence(100)}\n`;
    expect(splitTextChunks(text)).toEqual([{ start: 2, end: 102, content: sentence(100) }]);
  });

  it('T-209 D-100 빈 문자열·공백만 있으면 청크 없음', () => {
    expect(splitTextChunks('')).toEqual([]);
    expect(splitTextChunks(' \n\n ')).toEqual([]);
  });

  it('T-209 D-100 문단 경계를 먼저 쓰고, 작은 문단은 600자 안에서 묶는다', () => {
    const paragraphs = [sentence(300), sentence(250), sentence(400)];
    const text = paragraphs.join('\n\n');
    const chunks = splitTextChunks(text);
    expect(chunks.map((c) => c.content)).toEqual([
      `${paragraphs[0] ?? ''}\n\n${paragraphs[1] ?? ''}`,
      paragraphs[2],
    ]);
    expectOffsets(text, chunks);
  });

  it('T-209 D-100 긴 문단은 문장 끝에서 나누고, 문장 부호 없는 긴 글은 600자에서 자른다', () => {
    const text = [sentence(400), sentence(400), '나'.repeat(1300)].join(' ');
    const chunks = splitTextChunks(text);
    expect(chunks.every((c) => Array.from(c.content).length <= EMBEDDING_CHUNK_MAX_CHARS)).toBe(
      true,
    );
    expect(chunks[0]?.content).toBe(sentence(400));
    expect(chunks[1]?.content).toBe(sentence(400));
    expect(chunks.slice(2).map((c) => Array.from(c.content).length)).toEqual([600, 600, 100]);
    expectOffsets(text, chunks);
  });

  it('T-209 D-100 offset은 원문 시작 위치를 더하고, 오프셋은 코드포인트 기준(이모지 1자)', () => {
    const text = '😀😀 가나다.';
    const [chunk] = splitTextChunks(text, { offset: 10 });
    expect(chunk).toEqual({ start: 10, end: 17, content: text });
  });
});

describe('splitMarkdownChunks(07 5.7)', () => {
  it('T-209 07 5.7 H2/H3 섹션 경로를 붙이고 제목 줄은 청크에서 뺀다(H1 앞·뒤는 머리말)', () => {
    const markdown = [
      '# 세계관 설정',
      '머리말',
      '',
      '## 규칙 체계',
      '마나는 순환한다.',
      '### 마나',
      '마나는 유한하다.',
      '## 지리',
      '```',
      '## 코드 안 제목은 무시',
      '```',
    ].join('\n');
    const chunks = splitMarkdownChunks(markdown);
    expect(chunks.map(({ section, content }) => ({ section, content }))).toEqual([
      { section: '', content: '머리말' },
      { section: '규칙 체계', content: '마나는 순환한다.' },
      { section: '규칙 체계 > 마나', content: '마나는 유한하다.' },
      { section: '지리', content: '```\n## 코드 안 제목은 무시\n```' },
    ]);
    expectOffsets(markdown, chunks);
  });

  it('T-209 D-100 긴 섹션은 600자 이하 청크 여러 개로 나뉘고 같은 섹션 경로를 쓴다', () => {
    const body = Array.from({ length: 5 }, () => sentence(290)).join('\n\n');
    const markdown = `## 역사\n${body}`;
    const chunks = splitMarkdownChunks(markdown);
    expect(chunks).toHaveLength(3);
    expect(chunks.every((c) => c.section === '역사')).toBe(true);
    expect(chunks.every((c) => Array.from(c.content).length <= 600)).toBe(true);
    expectOffsets(markdown, chunks);
  });
});
