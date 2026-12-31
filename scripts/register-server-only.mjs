// Next 밖 Node 로더(tsx CLI·drizzle-kit·Playwright)에서 `server-only`를 빈 모듈로 푼다(01 3.3-5, D-698).
// 패키지의 `react-server` 조건(empty.js)을 이 지정자에만 붙이므로 다른 패키지 해석에는 영향이 없다.
// 사용: `tsx --import ./scripts/register-server-only.mjs <file>` 또는 `NODE_OPTIONS=--import=./scripts/register-server-only.mjs`.
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier !== 'server-only') return nextResolve(specifier, context);
    return nextResolve(specifier, {
      ...context,
      conditions: [...context.conditions, 'react-server'],
    });
  },
});
