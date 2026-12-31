// 라우트 목록 수집(NFR-401, D-635). `src/app` 아래 `route.ts`·`page.tsx`를 파일 시스템에서 모아 URL로 바꾼다.
// API 통합 테스트(auth-boundary.contract)와 페이지 E2E(auth-boundary.spec)가 같은 규칙을 쓴다.
import { globSync } from 'node:fs';
import path from 'node:path';

// Vitest·Playwright 모두 저장소 루트에서 돈다(integration-global.ts와 같은 기준).
export const APP_ROOT = path.resolve('src/app');

export const SAMPLE_UUID = '01900000-0000-7000-8000-000000000000';

// 동적 세그먼트 샘플 값: `*Id`는 UUIDv7, episodeNumber는 1, docType은 project_brief, 그 밖은 x.
export const sampleValue = (name: string): string => {
  if (name.endsWith('Id')) return SAMPLE_UUID;
  if (name === 'episodeNumber') return '1';
  if (name === 'docType') return 'project_brief';
  return 'x';
};

export interface CollectedRoute {
  // 절대 경로
  file: string;
  // 라우트 그룹·동적 세그먼트를 그대로 둔 경로(예: `/api/projects/[projectId]`, `/(app)/projects`)
  pattern: string;
  // 라우트 그룹을 빼고 동적 세그먼트를 샘플 값으로 채운 요청 경로
  url: string;
  params: Record<string, string>;
}

const ROUTE_GROUP = /^\(.+\)$/;
// `[x]`·`[...x]`·`[[...x]]`
const DYNAMIC_SEGMENT = /^\[{1,2}(?:\.{3})?([^\]]+)\]{1,2}$/;

export const toCollectedRoute = (file: string): CollectedRoute => {
  const dir = path.relative(APP_ROOT, path.dirname(file));
  const segments = dir === '' ? [] : dir.split(path.sep);
  const params: Record<string, string> = {};
  const urlSegments = segments
    .filter((segment) => !ROUTE_GROUP.test(segment))
    .map((segment) => {
      const name = DYNAMIC_SEGMENT.exec(segment)?.[1];
      if (name === undefined) return segment;
      params[name] = sampleValue(name);
      return params[name];
    });
  return { file, pattern: `/${segments.join('/')}`, url: `/${urlSegments.join('/')}`, params };
};

const collect = (pattern: string): CollectedRoute[] =>
  globSync(pattern, { cwd: APP_ROOT })
    .map((file) => toCollectedRoute(path.join(APP_ROOT, file)))
    .sort((a, b) => a.pattern.localeCompare(b.pattern));

export const collectApiRoutes = (): CollectedRoute[] => collect('api/**/route.ts');

export const collectPageRoutes = (): CollectedRoute[] => collect('**/page.tsx');
