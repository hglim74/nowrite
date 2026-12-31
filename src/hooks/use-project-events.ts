'use client';

// 프로젝트 SSE 구독(11 9.1, 08 5.5·5.6, D-151). `[projectId]/layout.tsx`가 탭당 EventSource 1개를 열고,
// 받은 이벤트로 TanStack Query 키를 무효화한다. 이벤트는 신호일 뿐이며 데이터는 API로 다시 읽는다(01 2.3-1).
// 연결 로직은 React 밖 `createProjectEventsConnection`에 두어 가짜 EventSource로 단위 테스트한다(D-705).
import { type QueryClient, type QueryKey, useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter } from 'next/navigation';
import {
  createContext,
  createElement,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';

import { ApiError, apiFetch } from '@/lib/api-client';
import {
  compareStreamIds,
  EVENT_TYPES,
  isStreamId,
  type ParsedEvent,
  parseEventFrame,
} from '@/server/events/schemas';

export type ProjectEventsStatus = 'connected' | 'reconnecting' | 'offline';

// 08 5.5-4·6, 11 9.1
export const ERROR_THRESHOLD = 3;
export const RECONNECT_BACKOFF_MS: readonly number[] = [3_000, 6_000, 12_000, 30_000];
export const OFFLINE_AFTER_MS = 30_000;
export const INVALIDATE_BATCH_MS = 16;

export const projectEventsUrl = (projectId: string): string =>
  `/api/projects/${encodeURIComponent(projectId)}/events`;

const MAX_BACKOFF_MS = 30_000;

export const reconnectDelayMs = (attempt: number): number =>
  RECONNECT_BACKOFF_MS[attempt] ?? MAX_BACKOFF_MS;

type TargetLike = Extract<ParsedEvent, { type: 'job.started' }>['data']['target'];

// 08 5.6 표의 엔티티 키. story_state의 `['episode', pid, lockedCount+1]`은 접두 `['episode', pid]`로 덮는다(D-705).
function targetKeys(projectId: string, target: TargetLike): QueryKey[] {
  switch (target.type) {
    case 'project':
      return [['project', projectId], ['projects']];
    case 'document':
    case 'document_version':
      return [
        ['project', projectId],
        ['document', projectId, target.docType],
        ['document-versions', projectId, target.docType],
      ];
    case 'episode':
    case 'episode_version':
      return [
        ['episodes', projectId],
        ['episode', projectId, target.episodeNumber],
      ];
    case 'plan_revision':
      return [
        ['plan-revisions', projectId],
        ['plan-revision', target.id],
        ['project', projectId],
      ];
  }
}

const COPYRIGHT_KEYS = (projectId: string): QueryKey[] => [
  ['copyright-reports', projectId],
  ['review-log-summary', projectId],
];

// 08 5.6. `job.progress`·`resync`는 무효화 대상이 아니므로 빈 배열(따로 처리).
export function invalidationKeys(event: ParsedEvent, projectId: string): QueryKey[] {
  switch (event.type) {
    case 'entity.updated': {
      const { data } = event;
      switch (data.entityType) {
        case 'project':
          return [['project', projectId], ['projects']];
        case 'document':
          return data.docType === undefined
            ? [
                ['project', projectId],
                ['document', projectId],
                ['document-versions', projectId],
              ]
            : targetKeys(projectId, { type: 'document', id: data.entityId, docType: data.docType });
        case 'episode':
          return data.episodeNumber === undefined
            ? [
                ['episodes', projectId],
                ['episode', projectId],
              ]
            : targetKeys(projectId, {
                type: 'episode',
                id: data.entityId,
                episodeNumber: data.episodeNumber,
              });
        case 'plan_revision':
          return targetKeys(projectId, { type: 'plan_revision', id: data.entityId });
        case 'story_state':
          return [
            ['story-state', projectId],
            ['episodes', projectId],
            ['episode', projectId],
          ];
        case 'copyright_settings':
          return [['project', projectId], ...COPYRIGHT_KEYS(projectId)];
        case 'review_log_export':
          return [
            ['review-log-exports', projectId],
            ['review-log-summary', projectId],
          ];
      }
    }
    case 'job.started':
    case 'job.succeeded':
    case 'job.failed': {
      const keys = [...targetKeys(projectId, event.data.target), ['jobs', projectId]];
      if (event.type === 'job.succeeded' && event.data.jobType === 'copyright_check') {
        keys.push(...COPYRIGHT_KEYS(projectId));
      }
      return keys;
    }
    case 'job.progress':
    case 'resync':
      return [];
  }
}

// 11 9.1 resync: 키 두 번째 값이 pid인 쿼리 + 대상 id로 찾는 접두 키. 불변 원문 `['version', …]`은 남긴다.
const ID_KEYED_PREFIXES = new Set(['plan-revision', 'copyright-report']);

export function isProjectQueryKey(queryKey: QueryKey, projectId: string): boolean {
  const [head, second] = queryKey;
  if (head === 'version') return false;
  return second === projectId || (typeof head === 'string' && ID_KEYED_PREFIXES.has(head));
}

interface JobListCache {
  items: { id: string; progress?: unknown }[];
}

const isJobListCache = (value: unknown): value is JobListCache =>
  typeof value === 'object' &&
  value !== null &&
  Array.isArray((value as { items?: unknown }).items);

// job.progress는 무효화하지 않고 J-02 캐시의 progress만 바꾼다(08 5.6). 엔티티 캐시 activeJob은 화면 작업이 붙인다.
function applyProgress(
  queryClient: QueryClient,
  projectId: string,
  event: Extract<ParsedEvent, { type: 'job.progress' }>,
): void {
  const { jobId, stage, percent, done, total, outputChars, item, attempt } = event.data;
  const progress = { stage, percent, done, total, outputChars, item, attempt };
  queryClient.setQueriesData({ queryKey: ['jobs', projectId] }, (old: unknown) => {
    if (!isJobListCache(old)) return old;
    return {
      ...old,
      items: old.items.map((item) => (item.id === jobId ? { ...item, progress } : item)),
    };
  });
}

// 브라우저 EventSource 중 쓰는 부분만 둔다.
export interface EventSourceLike {
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
  close(): void;
  onopen: ((event: Event) => void) | null;
  onerror: ((event: Event) => void) | null;
}

export type SessionCheck = 'ok' | 'unauthenticated' | 'unknown';

export interface ProjectEventsConnectionDeps {
  projectId: string;
  queryClient: QueryClient;
  createEventSource?: (url: string) => EventSourceLike;
  checkSession?: () => Promise<SessionCheck>;
  onUnauthenticated: () => void;
  onStatus?: (status: ProjectEventsStatus) => void;
  onEvent?: (event: ParsedEvent, id: string) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface ProjectEventsConnection {
  close(): void;
}

const browserEventSource = (url: string): EventSourceLike =>
  new EventSource(url, { withCredentials: true });

// A-03으로 세션을 다시 확인한다(08 5.5-4). 401만 로그인 이동이고 나머지 실패는 백오프 재연결이다.
export async function checkSessionViaApi(): Promise<SessionCheck> {
  try {
    await apiFetch('/api/auth/session');
    return 'ok';
  } catch (error) {
    return error instanceof ApiError && error.status === 401 ? 'unauthenticated' : 'unknown';
  }
}

// 401이면 로그인 화면으로 보낸다(11 4.3). 돌아올 경로는 현재 경로다.
export const loginPathFor = (pathname: string): string =>
  `/login?next=${encodeURIComponent(pathname)}`;

const noop = () => undefined;

export function createProjectEventsConnection({
  projectId,
  queryClient,
  createEventSource = browserEventSource,
  checkSession = checkSessionViaApi,
  onUnauthenticated,
  onStatus = noop,
  onEvent = noop,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
}: ProjectEventsConnectionDeps): ProjectEventsConnection {
  let source: EventSourceLike | null = null;
  let closed = false;
  let opened = false;
  let errors = 0;
  let attempt = 0;
  let lastId: string | null = null;
  let reconnectTimer: unknown = null;
  let offlineTimer: unknown = null;
  let flushTimer: unknown = null;
  const pending = new Map<string, QueryKey>();

  const setStatus = (status: ProjectEventsStatus) => {
    if (!closed) onStatus(status);
  };

  const startOfflineTimer = () => {
    offlineTimer ??= setTimer(() => {
      offlineTimer = null;
      setStatus('offline');
    }, OFFLINE_AFTER_MS);
  };

  const stopOfflineTimer = () => {
    if (offlineTimer !== null) clearTimer(offlineTimer);
    offlineTimer = null;
  };

  // 16ms 안의 같은 키는 한 번만 무효화한다(11 9.1 순서).
  const flush = () => {
    flushTimer = null;
    const keys = [...pending.values()];
    pending.clear();
    for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey });
  };

  const schedule = (keys: QueryKey[]) => {
    for (const key of keys) pending.set(JSON.stringify(key), key);
    if (pending.size > 0) flushTimer ??= setTimer(flush, INVALIDATE_BATCH_MS);
  };

  const handle = (type: string, message: MessageEvent<string>) => {
    const id = message.lastEventId;
    const event = parseEventFrame(type, message.data);
    if (event?.projectId !== projectId) return;
    if (event.type === 'resync') {
      // 서버가 정한 새 위치부터 다시 센다(08 5.5-2·3).
      lastId = isStreamId(id) ? id : null;
      pending.clear();
      void queryClient.invalidateQueries({
        predicate: (query) => isProjectQueryKey(query.queryKey, projectId),
      });
      onEvent(event, id);
      return;
    }
    if (!isStreamId(id)) return;
    // 재생 중복: 마지막 처리 ID 이하면 무시한다(08 5.5-7).
    if (lastId !== null && compareStreamIds(id, lastId) <= 0) return;
    lastId = id;
    if (event.type === 'job.progress') applyProgress(queryClient, projectId, event);
    else schedule(invalidationKeys(event, projectId));
    onEvent(event, id);
  };

  const open = () => {
    if (closed) return;
    const next = createEventSource(projectEventsUrl(projectId));
    source = next;
    for (const type of EVENT_TYPES) {
      next.addEventListener(type, (message) => {
        handle(type, message);
      });
    }
    next.onopen = () => {
      errors = 0;
      attempt = 0;
      stopOfflineTimer();
      setStatus('connected');
      // 재연결 성공 시 활성 작업과 현재 화면 쿼리를 1회 다시 읽는다(08 5.5-5).
      if (opened) {
        void queryClient.invalidateQueries({ queryKey: ['jobs', projectId] });
        void queryClient.refetchQueries({ type: 'active' });
      }
      opened = true;
    };
    next.onerror = () => {
      errors += 1;
      setStatus('reconnecting');
      startOfflineTimer();
      if (errors < ERROR_THRESHOLD) return;
      // 브라우저 자동 재연결(retry 3초)을 멈추고 세션 확인 후 백오프로 새로 연다(08 5.5-4).
      errors = 0;
      next.close();
      source = null;
      void checkSession().then((result) => {
        if (closed) return;
        if (result === 'unauthenticated') {
          onUnauthenticated();
          return;
        }
        reconnectTimer = setTimer(() => {
          reconnectTimer = null;
          open();
        }, reconnectDelayMs(attempt));
        attempt += 1;
      });
    };
  };

  open();

  return {
    close() {
      if (closed) return;
      closed = true;
      source?.close();
      source = null;
      for (const timer of [reconnectTimer, offlineTimer, flushTimer]) {
        if (timer !== null) clearTimer(timer);
      }
      pending.clear();
    },
  };
}

const ProjectEventsStatusContext = createContext<ProjectEventsStatus>('reconnecting');

// 탭당 연결 1개(11 9.1). 프로젝트 하위 화면 이동에서는 레이아웃이 남아 연결이 유지된다.
export function useProjectEvents(projectId: string): ProjectEventsStatus {
  const queryClient = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const [status, setStatus] = useState<ProjectEventsStatus>('reconnecting');
  // 화면 이동으로 경로가 바뀌어도 연결을 다시 열지 않도록 최신 경로는 ref로 읽는다.
  const pathnameRef = useRef(pathname);
  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);
  useEffect(() => {
    const connection = createProjectEventsConnection({
      projectId,
      queryClient,
      onStatus: setStatus,
      onUnauthenticated: () => {
        router.replace(loginPathFor(pathnameRef.current));
      },
    });
    return () => {
      connection.close();
    };
  }, [projectId, queryClient, router]);
  return status;
}

export function ProjectEventsProvider({
  projectId,
  children,
}: Readonly<{ projectId: string; children: ReactNode }>) {
  const status = useProjectEvents(projectId);
  return createElement(ProjectEventsStatusContext.Provider, { value: status }, children);
}

// 2.3 연결 표시·7.1-2 대체 폴링 판단용.
export const useProjectEventsStatus = (): ProjectEventsStatus =>
  useContext(ProjectEventsStatusContext);
