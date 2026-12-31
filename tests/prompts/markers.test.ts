import { describe, expect, it } from 'vitest';

import {
  splitBeatSections,
  splitNotes,
  toBodyTextOutput,
  toDocumentTextOutput,
} from '@/server/llm';

describe('splitNotes(10 1.4.1)', () => {
  it('단독 줄 <<<NOTES>>> 뒤의 "- " 줄을 메모로, 앞을 본문으로 나눈다', () => {
    const text = '# 작품 기획서\n\n본문 한 줄\n<<<NOTES>>>\n- 첫 메모\n-   둘째 메모  \n';
    expect(splitNotes(text)).toEqual({
      body: '# 작품 기획서\n\n본문 한 줄',
      notes: ['첫 메모', '둘째 메모'],
      strayNoteLines: [],
    });
  });

  it('마커가 없으면 전문이 본문이고 메모는 비어 있다', () => {
    expect(splitNotes('\n\n본문만 있다\n\n')).toEqual({
      body: '본문만 있다',
      notes: [],
      strayNoteLines: [],
    });
  });

  it('빈 NOTES(마커 뒤 줄 없음·빈 줄만)는 메모 0개다', () => {
    expect(splitNotes('본문\n<<<NOTES>>>').notes).toEqual([]);
    expect(splitNotes('본문\n<<<NOTES>>>\n\n  \n').notes).toEqual([]);
  });

  it('줄 중간의 <<<NOTES>>>는 마커가 아니다', () => {
    const text = '그가 <<<NOTES>>>라고 적었다\n- 본문 목록';
    expect(splitNotes(text)).toEqual({ body: text, notes: [], strayNoteLines: [] });
  });

  it('마커 줄 앞뒤 공백·탭과 \\r\\n 줄바꿈은 허용한다', () => {
    expect(splitNotes('본문\r\n \t<<<NOTES>>>  \r\n- 메모\r\n')).toEqual({
      body: '본문',
      notes: ['메모'],
      strayNoteLines: [],
    });
  });

  it('마커 뒤 "- "로 시작하지 않는 줄은 strayNoteLines로 따로 돌려준다', () => {
    expect(splitNotes('본문\n<<<NOTES>>>\n- 메모\n메모 형식 아님\n-붙여 씀')).toEqual({
      body: '본문',
      notes: ['메모'],
      strayNoteLines: ['메모 형식 아님', '-붙여 씀'],
    });
  });

  it('마커 앞 서두는 본문에 그대로 남긴다(서두 제거는 핸들러 몫)', () => {
    expect(splitNotes('네, 작성하겠습니다.\n\n# 제목\n<<<NOTES>>>').body).toBe(
      '네, 작성하겠습니다.\n\n# 제목',
    );
  });
});

describe('splitBeatSections(10 4.2 파서 규칙, D-61)', () => {
  it('단독 줄 <<<BEAT k>>>로 나누고 구간 앞뒤 공백 줄을 걷어낸다', () => {
    const body = '<<<BEAT 1>>>\n\n  첫 장면\n둘째 줄\n\n<<<BEAT 2>>>\n둘째 장면\n\n';
    expect(splitBeatSections(body)).toEqual({
      preamble: '',
      sections: [
        { beat: 1, text: '  첫 장면\n둘째 줄' },
        { beat: 2, text: '둘째 장면' },
      ],
    });
  });

  it('첫 마커 앞 텍스트는 preamble로 돌려준다', () => {
    expect(splitBeatSections('네, 쓰겠습니다.\n<<<BEAT 1>>>\n장면')).toEqual({
      preamble: '네, 쓰겠습니다.',
      sections: [{ beat: 1, text: '장면' }],
    });
  });

  it('줄 중간의 <<<BEAT k>>>나 형식이 다른 마커는 구간 경계가 아니다', () => {
    const body =
      '<<<BEAT 1>>>\n그는 <<<BEAT 2>>>를 보았다\n<<<BEAT x>>>\n<<<BEAT  3>>>\n<<<beat 4>>>';
    const { sections } = splitBeatSections(body);
    expect(sections).toHaveLength(1);
    expect(sections[0]?.text).toBe(
      '그는 <<<BEAT 2>>>를 보았다\n<<<BEAT x>>>\n<<<BEAT  3>>>\n<<<beat 4>>>',
    );
  });

  it('마커 줄 앞뒤 공백과 \\r\\n을 허용하고, 번호 순서·중복은 그대로 돌려준다', () => {
    const { sections } = splitBeatSections(' <<<BEAT 2>>>\t\r\n가\r\n<<<BEAT 2>>>\r\n나\r\n');
    expect(sections).toEqual([
      { beat: 2, text: '가' },
      { beat: 2, text: '나' },
    ]);
  });

  it('마커가 없으면 구간 0개이고 전문이 preamble이다', () => {
    expect(splitBeatSections('마커 없는 본문')).toEqual({
      preamble: '마커 없는 본문',
      sections: [],
    });
  });
});

describe('toBodyTextOutput·toDocumentTextOutput(10 3.1·4.2)', () => {
  it('비트 구간과 메모를 BodyTextOutput으로 만든다', () => {
    const parsed = toBodyTextOutput('<<<BEAT 1>>>\n가\n<<<BEAT 2>>>\n나\n<<<NOTES>>>\n- 메모');
    expect(parsed.preamble).toBe('');
    expect(parsed.result.success).toBe(true);
    expect(parsed.result.data).toEqual({
      segments: [
        { beatIndex: 1, text: '가' },
        { beatIndex: 2, text: '나' },
      ],
      notes: ['메모'],
    });
  });

  it('서두는 결과에서 빼고 preamble로 돌려준다', () => {
    const parsed = toBodyTextOutput('네, 쓰겠습니다.\n<<<BEAT 1>>>\n가');
    expect(parsed.preamble).toBe('네, 쓰겠습니다.');
    expect(parsed.result.data?.segments).toEqual([{ beatIndex: 1, text: '가' }]);
  });

  it('메모 6줄 이상은 스키마 위반이다(notes ≤ 5)', () => {
    const notes = Array.from({ length: 6 }, (_, i) => `- 메모 ${String(i + 1)}`).join('\n');
    const parsed = toBodyTextOutput(`<<<BEAT 1>>>\n가\n<<<NOTES>>>\n${notes}`);
    expect(parsed.result.success).toBe(false);
    expect(parsed.result.error?.issues[0]?.path).toEqual(['notes']);
  });

  it('구간 0개·빈 구간·BEAT 0은 스키마 위반이다', () => {
    expect(toBodyTextOutput('마커 없는 본문').result.error?.issues[0]?.path).toEqual(['segments']);
    expect(
      toBodyTextOutput('<<<BEAT 1>>>\n\n<<<BEAT 2>>>\n나').result.error?.issues[0]?.path,
    ).toEqual(['segments', 0, 'text']);
    expect(toBodyTextOutput('<<<BEAT 0>>>\n가').result.error?.issues[0]?.path).toEqual([
      'segments',
      0,
      'beatIndex',
    ]);
  });

  it('문서 텍스트 출력을 DocumentTextOutput으로 만든다', () => {
    const parsed = toDocumentTextOutput('## 개요\n내용\n<<<NOTES>>>\n- 확인 필요\n잘못된 줄');
    expect(parsed.result.data).toEqual({ markdown: '## 개요\n내용', notes: ['확인 필요'] });
    expect(parsed.strayNoteLines).toEqual(['잘못된 줄']);
  });

  it('문서 본문이 비면 스키마 위반이다', () => {
    expect(toDocumentTextOutput('<<<NOTES>>>\n- 메모').result.error?.issues[0]?.path).toEqual([
      'markdown',
    ]);
  });
});
