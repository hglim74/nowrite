// server-only-first 규칙 회귀 테스트(T-112, 01 3.3-5·7.4, D-698).
// 규칙 동작은 RuleTester로, 실제 적용 결과(누락 0건)는 `src/server/**` 파일 첫 줄을 직접 읽어 확인한다.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

import serverOnlyFirst from '../../../eslint-rules/server-only-first.mjs';

RuleTester.describe = describe;
RuleTester.it = it;

const SERVER_DIR = 'src/server';
// 도메인 schemas.ts(클라이언트 폼)와 events/schemas.ts(클라이언트 SSE 구독, D-702)
const SCHEMAS_FILE = /^src\/server\/(domain\/[^/]+|events)\/schemas\.ts$/;
// next.config.ts가 Next 밖 Node에서 로드하므로 server-only를 두지 않는다(D-698).
const NEXT_CONFIG_FILE = 'src/server/http/security-headers.ts';
const isExempt = (path: string) => SCHEMAS_FILE.test(path) || path === NEXT_CONFIG_FILE;
const SERVER_ONLY_LINE = "import 'server-only';";

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

const serverFiles = listFiles(SERVER_DIR).filter((path) => /\.tsx?$/.test(path));

new RuleTester({ languageOptions: { parser: tseslint.parser } }).run(
  'T-112 NFR-401 server-only-first',
  serverOnlyFirst,
  {
    valid: [
      { code: "import 'server-only';\n\nimport { z } from 'zod';\n" },
      { code: "import 'server-only';\n// 머리말 주석\nexport const a = 1;\n" },
    ],
    invalid: [
      {
        code: "// 머리말 주석\nimport { z } from 'zod';\n",
        errors: [{ messageId: 'missing' }],
        output: "import 'server-only';\n\n// 머리말 주석\nimport { z } from 'zod';\n",
      },
      {
        code: "import { z } from 'zod';\nimport 'server-only';\n",
        errors: [{ messageId: 'notFirst' }],
        output: "import 'server-only';\n\nimport { z } from 'zod';\n\n",
      },
      {
        // 주석 아래(2번째 줄 이후)에 있으면 첫 줄이 아니다.
        code: "// 머리말 주석\nimport 'server-only';\n",
        errors: [{ messageId: 'notFirst' }],
        output: "import 'server-only';\n\n// 머리말 주석\n\n",
      },
      {
        code: 'export const a = 1;\n',
        errors: [{ messageId: 'missing' }],
        output: "import 'server-only';\n\nexport const a = 1;\n",
      },
    ],
  },
);

describe('T-112 NFR-401 src/server 진입 파일 server-only 가드(01 3.3-5)', () => {
  it('T-112 NFR-401: src/server 파일은 schemas.ts·security-headers.ts를 빼고 모두 첫 줄이 server-only import다', () => {
    const missing = serverFiles.filter(
      (path) => !isExempt(path) && readFileSync(path, 'utf8').split('\n')[0] !== SERVER_ONLY_LINE,
    );
    expect(serverFiles.length).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });

  it('T-112 NFR-401: domain/*/schemas.ts(클라이언트 폼)·security-headers.ts(next.config.ts)는 server-only를 import하지 않는다(01 7.4)', () => {
    const exempt = serverFiles.filter(isExempt);
    expect(exempt).toContain(NEXT_CONFIG_FILE);
    expect(exempt).toContain('src/server/events/schemas.ts');
    expect(exempt.length).toBeGreaterThan(1);
    expect(exempt.filter((path) => readFileSync(path, 'utf8').includes("'server-only'"))).toEqual(
      [],
    );
  });
});
