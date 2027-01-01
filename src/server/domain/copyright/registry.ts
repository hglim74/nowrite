import 'server-only';

// 검사 항목 레지스트리와 적용 대상 매트릭스(06 FR-401, D-82·D-83·D-187). 항목 구현은 주입받는다.
// 운영 구현 6종은 T-301~T-306, 테스트는 tests/helpers의 FakeCopyrightItem을 쓴다(환경 변수 없음).
import { COPYRIGHT_ITEM_CODES, type CopyrightItemCode } from '@/db/schema/enums';

import type { CopyrightCheckItem, CopyrightTarget } from './types';

export interface CopyrightItemRegistry {
  // COPYRIGHT_ITEM_CODES 순서
  readonly items: readonly CopyrightCheckItem[];
  get(itemCode: CopyrightItemCode): CopyrightCheckItem;
}

// 6종이 정확히 1개씩 있어야 한다. 빠지거나 겹치면 시작할 때 실패시킨다.
export function createCopyrightItemRegistry(
  items: readonly CopyrightCheckItem[],
): CopyrightItemRegistry {
  const byCode = new Map<CopyrightItemCode, CopyrightCheckItem>();
  for (const item of items) {
    if (byCode.has(item.itemCode)) {
      throw new Error(`[copyright] 검사 항목 중복: ${item.itemCode}`);
    }
    byCode.set(item.itemCode, item);
  }
  const ordered = COPYRIGHT_ITEM_CODES.map((code) => {
    const item = byCode.get(code);
    if (item === undefined) throw new Error(`[copyright] 검사 항목 누락: ${code}`);
    return item;
  });
  return {
    items: ordered,
    get: (itemCode) => {
      const item = byCode.get(itemCode);
      if (item === undefined) throw new Error(`[copyright] 검사 항목 없음: ${itemCode}`);
      return item;
    },
  };
}

// input_filter 결과를 복사하는 AI 생성 source(03 FR-125 문서, 04 FR-222 회차).
const AI_SOURCES: ReadonlySet<string> = new Set([
  'ai_generate',
  'ai_revise',
  'ai_regenerate_full',
  'ai_regenerate_beat',
]);

// FR-401 ※1. revert는 호출자가 원본 버전의 source를 versionSource로 넘긴다(D-54).
function inputFilterApplicable(target: CopyrightTarget): boolean {
  if (target.targetType === 'project_input') return true;
  return target.versionSource !== null && AI_SOURCES.has(target.versionSource);
}

// 항목 하나의 적용 여부(FR-401 매트릭스). 비적용 항목은 applicable=false로 기록하고 집계에서 뺀다.
export function isItemApplicable(itemCode: CopyrightItemCode, target: CopyrightTarget): boolean {
  if (itemCode === 'input_filter') return inputFilterApplicable(target);
  if (target.targetType === 'project_input') return false;
  // ※3 ⑥ 문체 가이드는 설정·플롯 비교 대상이 아니다
  if (itemCode === 'plot_similarity') return target.subjectKind !== 'style_guide';
  return true;
}

// 대상의 항목별 적용 여부(COPYRIGHT_ITEM_CODES 순서).
export function applicabilityOf(
  target: CopyrightTarget,
): { itemCode: CopyrightItemCode; applicable: boolean }[] {
  return COPYRIGHT_ITEM_CODES.map((itemCode) => ({
    itemCode,
    applicable: isItemApplicable(itemCode, target),
  }));
}

// 항목 이름(06 15.1). CHECK_INCOMPLETE 문구의 {item}(09 5.8)과 화면 표시에 쓴다.
export const COPYRIGHT_ITEM_LABELS: Readonly<Record<CopyrightItemCode, string>> = {
  input_filter: '입력 필터',
  proper_noun: '고유명사 충돌',
  plot_similarity: '설정·플롯 유사도',
  text_similarity: '텍스트 유사도',
  quotation: '인용 검사',
  trademark_person: '상표·실존 인물',
};
