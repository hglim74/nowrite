// 워커 번들 설정(01 4장, 01 4.1, D-206·D-291). worker/index.ts를 dist/worker/index.js로 빌드한다.
// 의존성은 tsup 기본값대로 external이며, `@/` 별칭은 tsconfig paths로 푼다.
import { writeFile } from 'node:fs/promises';

import { defineConfig } from 'tsup';

const OUT_DIR = 'dist/worker';

export default defineConfig({
  entry: { index: 'worker/index.ts' },
  outDir: OUT_DIR,
  format: ['esm'],
  platform: 'node',
  target: 'node24',
  clean: true,
  sourcemap: true,
  splitting: false,
  // 저장소 package.json에 "type"이 없어 tsup 기본값은 .mjs다. start:worker 경로(01 4.1)에 맞춰 .js로 내고,
  // Node가 ESM으로 읽도록 출력 폴더에 {"type":"module"}을 둔다(D-297).
  outExtension: () => ({ js: '.js' }),
  onSuccess: async () => {
    await writeFile(`${OUT_DIR}/package.json`, `${JSON.stringify({ type: 'module' })}\n`);
  },
});
