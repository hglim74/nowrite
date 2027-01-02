// 입력 필터 경고 UX 문구·구간 규칙(06 FR-412, 11 5.2·5.3·2.4). 순수 함수만 본다.
import { describe, expect, it } from 'vitest';

import {
  inputFilterBannerText,
  inputFilterConfirmMessage,
  inputFilterHintMessage,
  markedSegments,
  previewRequestText,
  showsInputFilterBanner,
} from '@/lib/ui/input-filter';

const WARN = {
  verdict: 'warn' as const,
  findingCount: 3,
  reportId: 'rep-1',
  dismissed: false,
  firstFinding: { name: '나 혼자만 레벨업', field: 'keywords' },
};

describe('인라인 경고 문구(06 FR-412)', () => {
  it('FR-412 kind 라벨과 조사를 붙인다', () => {
    expect(inputFilterHintMessage({ kind: 'existing_work', name: '나 혼자만 레벨업' })).toBe(
      '‘나 혼자만 레벨업’은(는) 기존 작품명으로 보입니다. 특정 작품·인물을 모방하라는 지시는 생성에 반영되지 않으며, 결과물은 저작권 검사를 거칩니다.',
    );
    expect(inputFilterHintMessage({ kind: 'real_author', name: '홍길동' })).toMatch(
      /^‘홍길동’은\(는\) 실존 작가로 보입니다\./,
    );
    expect(inputFilterHintMessage({ kind: 'real_person', name: 'A' })).toContain('실존 인물로');
    expect(inputFilterHintMessage({ kind: 'existing_character', name: 'A' })).toContain(
      '기존 캐릭터명으로',
    );
    expect(inputFilterHintMessage({ kind: 'imitation_request', name: 'A' })).toContain(
      '모방 요청 표현으로',
    );
  });

  it('AC-412-1 전송 확인 모달 문구에 발견 수를 넣는다', () => {
    expect(inputFilterConfirmMessage(2)).toBe(
      '입력에 기존 작품·인물 언급이 2건 있습니다. 그대로 보내면 이 내용은 생성 기록과 저작권 검토 보고서에 경고로 남고, 승인할 때 사유를 입력해야 할 수 있습니다.',
    );
  });
});

describe('미리보기 요청·구간(08 3.3, D-737)', () => {
  it('FR-412 빈 입력과 4,000자 초과는 요청하지 않는다', () => {
    expect(previewRequestText('   ')).toBeNull();
    expect(previewRequestText('가'.repeat(4001))).toBeNull();
    expect(previewRequestText('  회귀  ')).toBe('회귀');
  });

  it('FR-412 trim + NFC 코드포인트 구간에 밑줄, 겹치는 구간은 합친다', () => {
    expect(
      markedSegments('  🗡 나 혼자만 레벨업처럼  ', [
        { start: 2, end: 11 },
        { start: 4, end: 6 },
      ]),
    ).toEqual([
      { text: '🗡 ', marked: false },
      { text: '나 혼자만 레벨업', marked: true },
      { text: '처럼', marked: false },
    ]);
    expect(markedSegments('abc', [])).toEqual([{ text: 'abc', marked: false }]);
  });
});

describe('보드 배너(06 FR-412, 11 2.4 순위 9)', () => {
  it('AC-412-2 warn ∧ 숨기지 않음일 때만 보인다', () => {
    expect(showsInputFilterBanner(WARN)).toBe(true);
    expect(showsInputFilterBanner({ ...WARN, dismissed: true })).toBe(false);
    expect(showsInputFilterBanner({ ...WARN, verdict: 'pass' })).toBe(false);
    expect(showsInputFilterBanner({ ...WARN, verdict: null })).toBe(false);
  });

  it('FR-412 배너 문구: 첫 발견 이름·필드 라벨과 나머지 건수', () => {
    expect(inputFilterBannerText(WARN)).toBe(
      '프로젝트 입력에서 기존 작품·인물 언급 3건이 감지되었습니다: ‘나 혼자만 레벨업’(키워드) 외 2건. 이 입력은 ① 작품 기획서 생성에 쓰이며, ① 저작권 검토에서 경고로 다시 표시됩니다.',
    );
    expect(
      inputFilterBannerText({ ...WARN, findingCount: 1, firstFinding: { name: 'X', field: null } }),
    ).toBe(
      '프로젝트 입력에서 기존 작품·인물 언급 1건이 감지되었습니다: ‘X’. 이 입력은 ① 작품 기획서 생성에 쓰이며, ① 저작권 검토에서 경고로 다시 표시됩니다.',
    );
  });
});
