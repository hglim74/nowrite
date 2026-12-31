// 01 3.3 레이어 규칙 회귀 테스트(T-008 완료 조건 ③, D-321).
// `pnpm lint:deps`와 같은 `.dependency-cruiser.cjs`로 위반 예제 폴더를 검사해 규칙마다 위반이 잡히는지 확인한다.
import { resolve } from 'node:path';

import { cruise, type ICruiseResult } from 'dependency-cruiser';
import extractDepcruiseOptions from 'dependency-cruiser/config-utl/extract-depcruise-options';
import extractTSConfig from 'dependency-cruiser/config-utl/extract-ts-config';
import { beforeAll, describe, expect, it } from 'vitest';

const fixtureDir = resolve('tests/fixtures/depcruise');

interface Violation {
  rule: string;
  from: string;
  to: string;
}

let violations: Violation[];

// 패키지 경로는 baseDir 기준 상대 경로·pnpm 저장소 경로로 나오므로 마지막 `node_modules/` 뒤만 남긴다.
const packagePath = (to: string) => to.replace(/^.*\/node_modules\//, 'node_modules/');

const violationsOf = (rule: string) =>
  violations.filter((v) => v.rule === rule).map(({ from, to }) => `${from} -> ${packagePath(to)}`);

beforeAll(async () => {
  const options = await extractDepcruiseOptions(resolve('.dependency-cruiser.cjs'));
  const output = await cruise(
    ['src'],
    { ...options, baseDir: fixtureDir },
    {},
    { tsConfig: extractTSConfig(resolve('tsconfig.json')) },
  );
  const result = output.output as ICruiseResult;
  violations = result.summary.violations.map((v) => ({
    rule: v.rule.name,
    from: v.from,
    to: v.to,
  }));
}, 30_000);

describe('T-008③ dependency-cruiser 레이어 규칙(01 3.3)', () => {
  it('no-cross-module-internals T-008③: 도메인 안·밖에서 다른 모듈 내부 파일 import를 잡는다', () => {
    expect(violationsOf('no-cross-module-internals').sort()).toEqual([
      'src/app/bad-internals.ts -> src/server/domain/project/service.ts',
      'src/server/domain/document/service.ts -> src/server/domain/approval/repository.ts',
    ]);
  });

  it('domain-no-llm T-008③: 도메인의 src/server/llm import를 잡는다', () => {
    expect(violationsOf('domain-no-llm')).toEqual([
      'src/server/domain/episode/service.ts -> src/server/llm/client.ts',
    ]);
  });

  it('no-circular T-008③: 순환 import를 잡는다', () => {
    // 순환 하나는 위반 한 건으로 보고된다.
    expect(violationsOf('no-circular')).toEqual([
      'src/server/infra/cycle-a.ts -> src/server/infra/cycle-b.ts',
    ]);
  });

  it('app-no-db T-008③: 표현 레이어의 src/db import를 잡는다', () => {
    expect(violationsOf('app-no-db')).toEqual(['src/app/bad-db.ts -> src/db/client.ts']);
  });

  it('client-no-server T-008③: src/components의 src/server import를 잡고 도메인 schemas.ts는 허용한다', () => {
    expect(violationsOf('client-no-server')).toEqual([
      'src/components/bad.ts -> src/server/http/respond.ts',
    ]);
  });

  it('lib-pure T-008③ T-112: src/lib의 다른 src 폴더·Node 내장 모듈·server-only import를 잡는다', () => {
    expect(violationsOf('lib-pure').sort()).toEqual([
      // `node:` 접두는 떼고 보고된다.
      'src/lib/bad-io.ts -> fs',
      'src/lib/bad-server-only.ts -> node_modules/server-only/index.js',
      'src/lib/bad.ts -> src/server/config/values.ts',
    ]);
  });

  it('llm-no-domain T-008③: src/server/llm의 도메인 import를 잡는다', () => {
    expect(violationsOf('llm-no-domain')).toEqual([
      'src/server/llm/client.ts -> src/server/domain/project/index.ts',
    ]);
  });

  it('domain-layer-direction T-008③: 3.3 그림에 없는 도메인 간 방향을 잡는다', () => {
    expect(violationsOf('domain-layer-direction')).toEqual([
      'src/server/domain/copyright/service.ts -> src/server/domain/document/index.ts',
    ]);
  });

  it('T-008③ 허용 예제(index 경유·허용 화살표·schemas.ts·lib 내부)는 위반이 아니다', () => {
    const allowedFiles = ['src/app/ok.ts', 'src/components/ok-form.ts', 'src/lib/ok.ts'];
    expect(violations.filter((v) => allowedFiles.includes(v.from))).toEqual([]);
    expect(violations.filter((v) => v.to === 'src/server/domain/copyright/index.ts')).toEqual([]);
  });

  it('T-008③ 위반은 위 규칙 8개에서만 나온다', () => {
    expect(new Set(violations.map((v) => v.rule))).toEqual(
      new Set([
        'no-cross-module-internals',
        'domain-no-llm',
        'no-circular',
        'app-no-db',
        'client-no-server',
        'lib-pure',
        'llm-no-domain',
        'domain-layer-direction',
      ]),
    );
  });
});
