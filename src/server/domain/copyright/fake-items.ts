import 'server-only';

// 운영 레지스트리의 임시 검사 항목(D-187). 항목 6종(T-301~T-306)이 들어오기 전까지 M2에서 문서 승인 흐름을
// 열기 위해 발견 0건을 돌려준다. T-307이 이 파일을 지우고 `grep -r FakeCopyrightItem src/` 0건을 확인한다.
import { COPYRIGHT_ITEM_CODES, type CopyrightItemCode } from '@/db/schema/enums';

import type { CopyrightCheckItem, ItemRunOutput } from './types';

export class FakeCopyrightItem implements CopyrightCheckItem {
  readonly itemCode: CopyrightItemCode;

  constructor(itemCode: CopyrightItemCode) {
    this.itemCode = itemCode;
  }

  readonly run: CopyrightCheckItem['run'] = () => {
    const output: ItemRunOutput = {
      findings: [],
      summary: '검사 항목 미구현(M3 예정) — 발견 사항 없음',
      model: null,
    };
    return Promise.resolve(output);
  };
}

export const createFakeCopyrightItems = (): CopyrightCheckItem[] =>
  COPYRIGHT_ITEM_CODES.map((code) => new FakeCopyrightItem(code));
