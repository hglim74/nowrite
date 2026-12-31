import { describe, expect, it } from 'vitest';

import { DEFAULT_NEXT_PATH, safeNextPath } from '@/lib/auth/next-path';

describe('safeNextPath', () => {
  it.each(['/projects', '/projects/1?tab=a', '/projects/1/episodes/3#top', '/usage?tab=ops'])(
    '11 5.0 같은 출처 경로 %s는 그대로 쓴다',
    (path) => {
      expect(safeNextPath(path)).toBe(path);
    },
  );

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['빈 값', ''],
    ['상대 경로', 'projects'],
    ['프로토콜 상대', '//evil.com'],
    ['프로토콜 상대 + 경로', '//evil.com/projects'],
    ['역슬래시', '/\\evil.com'],
    ['중간 역슬래시', '/projects\\..\\x'],
    ['절대 URL', 'https://evil.com'],
    ['javascript 스킴', 'javascript:alert(1)'],
    ['탭 문자', '/\t/evil.com'],
    ['개행 문자', '/projects\n'],
    ['로그인 경로', '/login'],
    ['로그인 경로 + next', '/login?next=/x'],
    ['로그인 하위 경로', '/login/x'],
  ])('11 5.0 NFR-406 %s는 /projects로 바꾼다', (_label, raw) => {
    expect(safeNextPath(raw)).toBe(DEFAULT_NEXT_PATH);
  });

  it('11 5.0 /loginx처럼 로그인으로 시작만 하는 다른 경로는 그대로 쓴다', () => {
    expect(safeNextPath('/loginx')).toBe('/loginx');
  });
});
