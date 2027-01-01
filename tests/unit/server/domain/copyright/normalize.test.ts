// 텍스트 유사도 정규화(06 FR-440 1~7단계, D-84, T-305). 색인·검사가 같은 함수를 쓴다.
import { describe, expect, it } from 'vitest';

import { normalizeForSimilarity, toOriginalSpan } from '@/server/domain/copyright/normalize';

const plain = (text: string) => normalizeForSimilarity(text, { markdown: false }).chars.join('');
const markdown = (text: string) => normalizeForSimilarity(text, { markdown: true }).chars.join('');

describe('normalizeForSimilarity', () => {
  it('AC-440-1 공백 차이만 있는 두 문장 → 같은 정규화 결과', () => {
    expect(plain('그는 칼을 들었다.')).toBe('그는칼을들었다.');
    expect(plain('그는칼을 들었다 .')).toBe('그는칼을들었다.');
  });

  it('FR-440 예시 “그건… 안 돼.” → "그건...안돼."(8자)', () => {
    const result = plain('“그건… 안 돼.”');
    expect(result).toBe('"그건...안돼."');
    expect(Array.from(result)).toHaveLength(10);
  });

  it('FR-440 2단계 전각 ASCII → 반각, 전각 공백 제거', () => {
    expect(plain('ＡＢＣ！　１２３')).toBe('abc!123');
  });

  it('FR-440 3단계 따옴표 통일', () => {
    expect(plain('「가」『나』„다“‘라’‚마＇＂')).toBe(`"가""나""다"'라''마'"`);
  });

  it('FR-440 4단계 말줄임 통일·같은 문장부호 4개 이상 → 3개', () => {
    expect(plain('아…‥')).toBe('아...');
    expect(plain('헉!!!!!')).toBe('헉!!!');
    expect(plain('음......')).toBe('음...');
    expect(plain('ㅋㅋㅋㅋㅋ')).toBe('ㅋㅋㅋㅋㅋ');
  });

  it('FR-440 5단계 라틴 소문자화, 그 밖 문자는 그대로', () => {
    expect(plain('Hello ÉCOLE Ω')).toBe('helloécoleΩ');
  });

  it('FR-440 6단계 공백류(탭·줄바꿈·NBSP·제로폭) 전부 제거', () => {
    expect(plain('가\t나\r\n다 라​마‍바﻿사')).toBe('가나다라마바사');
  });

  it('FR-440 1단계 NFD → NFC, 원문 span은 합쳐진 코드포인트 묶음', () => {
    const nfd = '가나'.normalize('NFD');
    const result = normalizeForSimilarity(`x${nfd}`, { markdown: false });
    expect(result.chars.join('')).toBe('x가나');
    expect(toOriginalSpan(result, 1, 3)).toEqual({ start: 1, end: 1 + Array.from(nfd).length });
  });

  it('FR-440 7단계 Markdown 표기 제거(문서만), 표 셀 텍스트는 남김', () => {
    const doc = [
      '# 제목',
      '## 1막',
      '- 항목 **강조**와 __밑줄__',
      '> * 인용 안 목록',
      '12. 번호 목록',
      '| 용어 | 설명 |',
      '|---|:---:|',
      '| 마교 | 교단 |',
      '---',
      '#해시태그',
    ].join('\n');
    expect(markdown(doc)).toBe('제목1막항목강조와밑줄인용안목록번호목록용어설명마교교단#해시태그');
    expect(plain('- 항목 **강조**')).toBe('-항목**강조**');
  });

  it('FR-440 대응표 → 정규화 구간을 원문 코드포인트 span으로', () => {
    const text = '그는  “칼을”  들었다';
    const result = normalizeForSimilarity(text, { markdown: false });
    expect(result.chars.join('')).toBe('그는"칼을"들었다');
    const start = result.chars.indexOf('칼');
    const span = toOriginalSpan(result, start, start + 2);
    expect(Array.from(text).slice(span.start, span.end).join('')).toBe('칼을');
  });

  it('FR-440 말줄임 1글자 → 3글자가 같은 원문 구간을 가리킴', () => {
    const result = normalizeForSimilarity('아…', { markdown: false });
    expect(result.starts).toEqual([0, 1, 1, 1]);
    expect(result.ends).toEqual([1, 2, 2, 2]);
  });
});
