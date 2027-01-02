// 외부 표절 검사 어댑터(01 6.2·6.3, 06 FR-492, D-08, ADR-10). MVP `none` 구현만 확인한다.
import { describe, expect, it } from 'vitest';

import { createPlagiarismChecker, NonePlagiarismChecker } from '@/server/adapters/plagiarism';

describe('PlagiarismChecker none(06 FR-492)', () => {
  it('AC-492-1 none 구현은 항상 { status: not_checked, provider: none }을 돌려준다', async () => {
    const checker = new NonePlagiarismChecker();

    expect(checker.name).toBe('none');
    await expect(checker.check('# 기획서\n아무 본문', {})).resolves.toEqual({
      status: 'not_checked',
      provider: 'none',
    });
    await expect(checker.check('', {})).resolves.toEqual({
      status: 'not_checked',
      provider: 'none',
    });
  });

  it('FR-492 이미 취소된 signal이면 결과 대신 취소 사유로 실패한다', async () => {
    const controller = new AbortController();
    controller.abort(new Error('canceled'));

    await expect(
      new NonePlagiarismChecker().check('본문', { signal: controller.signal }),
    ).rejects.toThrow('canceled');
  });

  it('FR-492 01 6.3 PLAGIARISM_PROVIDER=none → none 구현', () => {
    expect(createPlagiarismChecker({ env: { PLAGIARISM_PROVIDER: 'none' } })).toBeInstanceOf(
      NonePlagiarismChecker,
    );
  });
});
