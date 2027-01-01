import 'server-only';

// 최종 판정 집계(06 FR-460). 순수 함수이며 06 FR-460 표와 1:1로 단위 테스트한다(14 4.5).
import {
  COPYRIGHT_ITEM_CODES,
  type CopyrightItemCode,
  type CopyrightVerdict,
} from '@/db/schema/enums';

import { CheckIncompleteError } from './errors';

export const VERDICT_RANK: Record<CopyrightVerdict, number> = { pass: 0, warn: 1, block: 2 };

export interface ItemResult {
  itemCode: CopyrightItemCode;
  applicable: boolean;
  // failed면 보고서를 만들지 않는다
  status: 'completed' | 'failed';
  // applicable=false면 null
  verdict: CopyrightVerdict | null;
}

const severer = (a: CopyrightVerdict, b: CopyrightVerdict): CopyrightVerdict =>
  VERDICT_RANK[b] > VERDICT_RANK[a] ? b : a;

// 항목 판정 = 그 항목 finding 판정의 최댓값(발견 0건이면 pass). note(pass) finding은 판정을 올리지 않는다.
export function itemVerdict(findings: readonly { verdict: CopyrightVerdict }[]): CopyrightVerdict {
  return findings.reduce<CopyrightVerdict>((acc, finding) => severer(acc, finding.verdict), 'pass');
}

// 적용 항목 판정 중 가장 심한 것. 6종이 정확히 1개씩 있고 적용 항목이 모두 완료됐을 때만 값을 돌려주고,
// 아니면 CheckIncompleteError(job:CHECK_INCOMPLETE)를 던진다(R-EX-CR-3, GWT-460-2).
// "판정 없음 → pass" 기본값 분기를 두지 않는다(R-EX-CR-2): 적용 항목의 verdict가 null이면 실패로 본다.
export function aggregateVerdict(items: readonly ItemResult[]): CopyrightVerdict {
  const codes = new Set(items.map((item) => item.itemCode));
  const missing = COPYRIGHT_ITEM_CODES.find((code) => !codes.has(code));
  if (missing !== undefined) throw new CheckIncompleteError(missing);
  if (items.length !== COPYRIGHT_ITEM_CODES.length) throw new CheckIncompleteError(null);

  let verdict: CopyrightVerdict = 'pass';
  for (const item of items) {
    if (!item.applicable) continue;
    if (item.status !== 'completed' || item.verdict === null) {
      throw new CheckIncompleteError(item.itemCode);
    }
    verdict = severer(verdict, item.verdict);
  }
  return verdict;
}
