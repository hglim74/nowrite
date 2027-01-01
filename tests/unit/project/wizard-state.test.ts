// 생성 마법사 순수 상태(11 5.2, 03 FR-101·102). 단계 검증·직접 진입·칩 입력·임시 저장 직렬화를 본다.
import { describe, expect, it } from 'vitest';

import {
  addChips,
  formatIntegerField,
  initialWizardValues,
  isStepValid,
  parseIntegerField,
  parseStepParam,
  parseStoredWizard,
  reachableStep,
  serializeWizard,
  stepOfField,
  toCreateProjectBody,
  validateStep,
  type WizardValues,
} from '@/components/project/wizard/wizard-state';
import { allowedCharRange } from '@/server/domain/project/schemas';

const filled = (patch: Partial<WizardValues> = {}): WizardValues => ({
  ...initialWizardValues(),
  genreTemplate: 'wuxia',
  keywords: ['회귀'],
  ...patch,
});

describe('단계 검증(FR-101 "다음" 활성 조건)', () => {
  it('AC-101-1 단계 2 키워드 0개 → 무효, 1개 → 유효', () => {
    expect(isStepValid(2, filled({ keywords: [] }))).toBe(false);
    expect(validateStep(2, filled({ keywords: [] }))).toHaveProperty('keywords');
    expect(isStepValid(2, filled())).toBe(true);
  });

  it('FR-101 단계 1 장르 미선택 → 무효', () => {
    expect(isStepValid(1, initialWizardValues())).toBe(false);
    expect(isStepValid(1, filled())).toBe(true);
  });

  it('FR-102 단계 3 쉼표 숫자는 허용, 범위 밖·소수·min>max는 필드 오류', () => {
    expect(isStepValid(3, filled({ totalEpisodes: '1,00', charsMin: '5,000' }))).toBe(true);
    expect(validateStep(3, filled({ totalEpisodes: '501' }))).toHaveProperty('totalEpisodes');
    expect(validateStep(3, filled({ totalEpisodes: '10.5' }))).toHaveProperty('totalEpisodes');
    expect(validateStep(3, filled({ charsMin: '7,000', charsMax: '6,000' }))).not.toEqual({});
    expect(validateStep(3, filled({ lengthTolerance: '31' }))).toHaveProperty('lengthTolerance');
  });

  it('FR-101 단계 4 금지 요소 0개 허용, 단계 5 메모 2,001자 무효', () => {
    expect(isStepValid(4, filled())).toBe(true);
    expect(validateStep(5, filled({ ideaMemo: '가'.repeat(2_001) }))).toHaveProperty('ideaMemo');
    expect(isStepValid(5, filled({ ideaMemo: '가'.repeat(2_000) }))).toBe(true);
  });

  it('FR-101 단계 6은 1~5단계 오류를 모두 모은다', () => {
    const errors = validateStep(6, filled({ keywords: [], totalEpisodes: '0' }));
    expect(Object.keys(errors).sort()).toEqual(['keywords', 'totalEpisodes']);
  });

  it('AC-101-2 min 5,000 · max 6,000 · 허용 오차 10 → 허용 범위 4,500~6,600', () => {
    const body = toCreateProjectBody(
      filled({ charsMin: '5,000', charsMax: '6,000', lengthTolerance: '10' }),
    );
    expect(
      allowedCharRange(body.charsPerEpisode!.min, body.charsPerEpisode!.max, body.lengthTolerance!),
    ).toEqual({
      min: 4_500,
      max: 6_600,
    });
  });
});

describe('직접 진입·단계 파라미터(11 5.2 권한 행)', () => {
  it('11 5.2 ?step=6 직접 진입 시 앞 단계가 무효면 첫 무효 단계로 보낸다', () => {
    expect(reachableStep(6, initialWizardValues())).toBe(1);
    expect(reachableStep(6, filled({ keywords: [] }))).toBe(2);
    expect(reachableStep(6, filled())).toBe(6);
  });

  it('11 5.2 잘못된 step 파라미터는 1단계', () => {
    expect(parseStepParam(null)).toBe(1);
    expect(parseStepParam('7')).toBe(1);
    expect(parseStepParam('abc')).toBe(1);
    expect(parseStepParam('3')).toBe(3);
  });

  it('11 4.4 서버 오류 경로 → 단계', () => {
    expect(stepOfField('keywords[0]')).toBe(2);
    expect(stepOfField('charsPerEpisode.max')).toBe(3);
    expect(stepOfField('ideaMemo')).toBe(5);
    expect(stepOfField('unknown')).toBeNull();
  });
});

describe('입력 변환', () => {
  it('11 5.2 ChipInput 쉼표 분리·trim·대소문자 무시 중복 제거', () => {
    expect(addChips(['Hero'], ' hero , 회귀,, 복수 ')).toEqual(['Hero', '회귀', '복수']);
  });

  it('11 5.2 NumberField 천 단위 쉼표 표시, 전송 시 제거', () => {
    expect(formatIntegerField('5000')).toBe('5,000');
    expect(formatIntegerField('abc')).toBe('abc');
    expect(parseIntegerField('6,600')).toBe(6_600);
    expect(parseIntegerField('')).toBeNaN();
  });

  it('AC-102-5 빈 제목은 본문에서 빠진다', () => {
    expect(toCreateProjectBody(filled())).not.toHaveProperty('title');
    expect(toCreateProjectBody(filled({ title: '검성' }))).toHaveProperty('title', '검성');
  });
});

describe('임시 저장(AC-101-3)', () => {
  it('AC-101-3 직렬화한 값을 그대로 복원한다', () => {
    const values = filled({ title: '귀환한 검성', forbiddenElements: ['불륜'], ideaMemo: '메모' });
    expect(parseStoredWizard(serializeWizard(values))).toEqual(values);
  });

  it('AC-101-3 깨진 값·형식이 다른 값은 null(처음 값으로 시작)', () => {
    expect(parseStoredWizard(null)).toBeNull();
    expect(parseStoredWizard('{not json')).toBeNull();
    expect(parseStoredWizard(JSON.stringify({ keywords: 'x' }))).toBeNull();
  });
});
