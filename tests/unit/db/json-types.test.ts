// json-types.ts는 타입만 있으므로 검사는 타입 수준에서 한다. tsc(typecheck)가 이 파일을 검사한다.
import { describe, expectTypeOf, it } from 'vitest';

import type { CopyrightItemCode, CopyrightVerdict, DocumentType } from '@/db/schema/enums';
import type {
  CopyrightItemResult,
  CopyrightReportItems,
  DocumentBasis,
  ExternalPlagiarism,
  InputFilterResult,
  JobError,
  JobResult,
  JobUsage,
  PlanRevisionDiff,
} from '@/db/schema/json-types';

describe('T-101 json-types', () => {
  it('T-101 json-types DocumentBasis는 DocumentType 키만 허용한다', () => {
    expectTypeOf<{ worldbuilding: string }>().toExtend<DocumentBasis>();
    expectTypeOf<{ project_settings_rev: number }>().toExtend<DocumentBasis>();
    expectTypeOf<
      keyof Exclude<DocumentBasis, { project_settings_rev: number }>
    >().toEqualTypeOf<DocumentType>();
    // @ts-expect-error 문서 타입이 아닌 키는 거부한다
    const wrong: DocumentBasis = { synopsis: 'v1' };
    expectTypeOf(wrong).not.toBeAny();
  });

  it('T-101 json-types CopyrightItemResult.itemCode는 COPYRIGHT_ITEM_CODES 유니온이다', () => {
    expectTypeOf<CopyrightItemResult['itemCode']>().toEqualTypeOf<CopyrightItemCode>();
    expectTypeOf<CopyrightItemResult['verdict']>().toEqualTypeOf<CopyrightVerdict | null>();
  });

  it('T-101 json-types AC-470-2 CopyrightReportItems는 6개 항목 코드 순서가 고정이다', () => {
    expectTypeOf<CopyrightReportItems['length']>().toEqualTypeOf<6>();
    expectTypeOf<CopyrightReportItems[0]['itemCode']>().toEqualTypeOf<'input_filter'>();
    expectTypeOf<CopyrightReportItems[5]['itemCode']>().toEqualTypeOf<'trademark_person'>();
  });

  it('T-101 json-types InputFilterResult.verdict는 CopyrightVerdict다', () => {
    expectTypeOf<InputFilterResult['verdict']>().toExtend<CopyrightVerdict>();
    // 입력 필터는 block을 내지 않는다(D-82).
    expectTypeOf<InputFilterResult['verdict']>().toEqualTypeOf<'pass' | 'warn'>();
  });

  it('T-101 json-types JobResult.notes는 string[] 필수다', () => {
    expectTypeOf<JobResult['notes']>().toEqualTypeOf<string[]>();
    // @ts-expect-error notes가 없으면 거부한다
    const wrong: JobResult = { versionId: 'v' };
    expectTypeOf(wrong).not.toBeAny();
  });

  it('T-101 json-types AC-492-1 ExternalPlagiarism은 MVP 기본값을 허용한다', () => {
    expectTypeOf<{ status: 'not_checked'; provider: 'none' }>().toExtend<ExternalPlagiarism>();
  });

  it('T-101 json-types JobError·JobUsage·PlanRevisionDiff 필드가 07 5.16·5.24 형식이다', () => {
    expectTypeOf<JobError>().toHaveProperty('item').toEqualTypeOf<CopyrightItemCode | undefined>();
    expectTypeOf<JobUsage['costEstimateUsd']>().toEqualTypeOf<number | null>();
    expectTypeOf<PlanRevisionDiff['source']>().toEqualTypeOf<'ai' | 'revert'>();
  });
});
