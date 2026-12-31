// 01 3.3 의존 규칙. 규칙 이름은 명세 목록과 1:1이고, 같은 이름의 항목이 여럿이면 한 규칙을 나눠 적은 것이다.
// `domain-layer-direction`은 3.3 그림의 도메인 간 허용 화살표만 남기는 보조 규칙이다(D-324).

/** 3.3 그림에서 도메인 모듈별로 import할 수 있는 다른 도메인 모듈 */
const allowedDomainDeps = {
  auth: [],
  project: [],
  copyright: ['project'],
  approval: ['copyright'],
  'story-state': ['project'],
  document: ['approval', 'copyright', 'project'],
  episode: ['document', 'story-state', 'approval', 'copyright', 'project'],
  'plan-revision': ['episode', 'document', 'approval', 'project'],
};

const domainDirectionRules = Object.entries(allowedDomainDeps).map(([module, allowed]) => ({
  name: 'domain-layer-direction',
  severity: 'error',
  comment: `${module} 모듈은 3.3 그림의 허용 화살표(${allowed.join(', ') || '없음'}) 외 도메인 모듈을 import하지 않는다.`,
  from: { path: `^src/server/domain/${module}/` },
  to: {
    path: '^src/server/domain/[^/]+/',
    pathNot: `^src/server/domain/(${[module, ...allowed].join('|')})/`,
  },
}));

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-cross-module-internals',
      severity: 'error',
      comment: '다른 도메인 모듈은 index.ts(예외: schemas.ts)로만 import한다.',
      from: { path: '^src/server/domain/([^/]+)/' },
      to: {
        path: '^src/server/domain/[^/]+/',
        pathNot: ['^src/server/domain/$1/', '^src/server/domain/[^/]+/(index|schemas)\\.ts$'],
      },
    },
    {
      name: 'no-cross-module-internals',
      severity: 'error',
      comment: '도메인 밖에서는 도메인 모듈의 index.ts(예외: schemas.ts)로만 import한다.',
      from: { path: '^(src|worker)/', pathNot: '^src/server/domain/' },
      to: {
        path: '^src/server/domain/[^/]+/',
        pathNot: '^src/server/domain/[^/]+/(index|schemas)\\.ts$',
      },
    },
    {
      name: 'domain-no-llm',
      severity: 'error',
      comment:
        '도메인은 LLM·어댑터·핸들러·맥락 조립기를 import하지 않는다. LLM 작업은 @/server/jobs/queue의 enqueue로 맡긴다.',
      from: { path: '^src/server/domain/' },
      to: { path: '^src/server/(llm|adapters|jobs/handlers|jobs/context)/' },
    },
    {
      name: 'no-circular',
      severity: 'error',
      comment: '순환 의존 금지.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'app-no-db',
      severity: 'error',
      comment: '표현 레이어는 DB와 리포지토리를 직접 import하지 않는다(도메인 서비스 경유).',
      from: { path: '^src/(app|components)/' },
      to: { path: ['^src/db/', '^src/server/domain/[^/]+/repository(\\.ts$|/)'] },
    },
    {
      name: 'client-no-server',
      severity: 'error',
      comment:
        "src/components·src/hooks는 src/server를 import하지 않는다(예외: 클라이언트 폼용 도메인 schemas.ts·SSE 이벤트 events/schemas.ts, 7.4·D-702). 'use client' 파일은 src/server 진입 파일의 import 'server-only'가 빌드에서 막는다(D-324).",
      from: { path: '^src/(components|hooks)/' },
      to: {
        path: '^src/server/',
        pathNot: '^src/server/(domain/[^/]+|events)/schemas\\.ts$',
      },
    },
    {
      name: 'lib-pure',
      severity: 'error',
      comment: 'src/lib는 src의 다른 폴더를 import하지 않는다.',
      from: { path: '^src/lib/' },
      to: { path: '^src/(?!lib/)' },
    },
    {
      name: 'lib-pure',
      severity: 'error',
      comment: 'src/lib는 I/O(Node 내장 모듈)와 server-only를 import하지 않는다(3.1).',
      from: { path: '^src/lib/' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'lib-pure',
      severity: 'error',
      comment: 'src/lib는 I/O(Node 내장 모듈)와 server-only를 import하지 않는다(3.1).',
      from: { path: '^src/lib/' },
      to: { path: '(^|/)node_modules/server-only/' },
    },
    {
      name: 'llm-no-domain',
      severity: 'error',
      comment: 'src/server/llm은 도메인 모듈을 import하지 않는다.',
      from: { path: '^src/server/llm/' },
      to: { path: '^src/server/domain/' },
    },
    ...domainDirectionRules,
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(\\.next|dist)/' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      mainFields: ['module', 'main', 'types', 'typings'],
    },
    reporterOptions: {
      text: { highlightFocused: true },
    },
  },
};
