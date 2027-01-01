// 저작권 검사 항목 fake(D-187, 14 3.1). 레지스트리에 팩토리로 주입하고 환경 변수로 켜지 않는다.
// 운영 항목 6종(T-301~T-306) 대신 정해 둔 발견 사항을 돌려주거나 실패한다.
import { COPYRIGHT_ITEM_CODES, type CopyrightItemCode } from '@/db/schema/enums';
import type { CopyrightEngine } from '@/db/schema/json-types';
import type {
  CopyrightCheckItem,
  CopyrightTarget,
  FindingDraft,
  ItemRunOutput,
} from '@/server/domain/copyright/types';

export interface FakeCopyrightItemOptions {
  findings?: FindingDraft[];
  summary?: string;
  model?: string | null;
  // 설정하면 run이 이 오류로 reject한다(GWT-402-*, AC-460-4)
  failWith?: Error;
}

export class FakeCopyrightItem implements CopyrightCheckItem {
  readonly itemCode: CopyrightItemCode;
  readonly calls: CopyrightTarget[] = [];
  private readonly options: FakeCopyrightItemOptions;

  constructor(itemCode: CopyrightItemCode, options: FakeCopyrightItemOptions = {}) {
    this.itemCode = itemCode;
    this.options = options;
  }

  // 문맥(ctx)은 쓰지 않는다
  readonly run: CopyrightCheckItem['run'] = (target) => {
    this.calls.push(target);
    if (this.options.failWith !== undefined) return Promise.reject(this.options.failWith);
    const findings = this.options.findings ?? [];
    const output: ItemRunOutput = {
      findings,
      summary: this.options.summary ?? `fake ${this.itemCode}: 발견 ${String(findings.length)}건`,
      model: this.options.model ?? null,
    };
    return Promise.resolve(output);
  };
}

// 항목 6종 fake. overrides에 없는 항목은 발견 0건(pass)이다.
export function fakeCopyrightItems(
  overrides: Partial<Record<CopyrightItemCode, FakeCopyrightItemOptions>> = {},
): FakeCopyrightItem[] {
  return COPYRIGHT_ITEM_CODES.map((code) => new FakeCopyrightItem(code, overrides[code]));
}

// 보고서 engine(06 FR-470). fake 공급자 값이다.
export function fakeCopyrightEngine(): CopyrightEngine {
  return {
    appVersion: 'test',
    models: [],
    promptVersions: {},
    webSearch: { provider: 'fake', toolVersion: 'fake' },
    embedding: { provider: 'fake', model: 'fake' },
    lexiconVersion: 'test',
    normalizerVersion: 'test',
  };
}

// 규칙 ID가 든 발견 사항 1건(07 5.19 evidence 1~1,000자).
export function fakeFinding(
  verdict: FindingDraft['verdict'],
  overrides: Partial<FindingDraft> = {},
): FindingDraft {
  return {
    verdict,
    span: { start: 0, end: 4 },
    excerpt: '테스트',
    evidence: 'R-FAKE-1',
    ...overrides,
  };
}
