// 워커 번들 설정(01 4장, 01 4.1, D-206·D-291). worker/index.ts를 dist/worker/index.js로 빌드한다.
// 의존성은 tsup 기본값대로 external이며, `@/` 별칭은 tsconfig paths로 푼다.
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'tsup';

const OUT_DIR = 'dist/worker';
// 워커는 Next 밖이라 server-only(throw)를 패키지의 빈 모듈로 바꿔 번들에 넣는다(01 3.3-5, D-698).
const SERVER_ONLY_EMPTY = fileURLToPath(
  new URL('./node_modules/server-only/empty.js', import.meta.url),
);

export default defineConfig({
  entry: { index: 'worker/index.ts' },
  outDir: OUT_DIR,
  format: ['esm'],
  platform: 'node',
  target: 'node24',
  clean: true,
  sourcemap: true,
  splitting: false,
  // dependencies의 external 처리보다 아래 플러그인이 먼저 보도록 번들 대상으로 둔다.
  noExternal: ['server-only'],
  esbuildPlugins: [
    {
      name: 'server-only-empty',
      setup(build) {
        build.onResolve({ filter: /^server-only$/ }, () => ({ path: SERVER_ONLY_EMPTY }));
      },
    },
  ],
  // 저장소 package.json에 "type"이 없어 tsup 기본값은 .mjs다. start:worker 경로(01 4.1)에 맞춰 .js로 내고,
  // Node가 ESM으로 읽도록 출력 폴더에 {"type":"module"}을 둔다(D-297).
  outExtension: () => ({ js: '.js' }),
  onSuccess: async () => {
    await writeFile(`${OUT_DIR}/package.json`, `${JSON.stringify({ type: 'module' })}\n`);
  },
});
