// 프로젝트 SSE 구독 클라이언트(11 9.1, 08 5.5·5.6, T-110). 가짜 EventSource·타이머로 React 없이 검사한다(D-705).
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import {
  createProjectEventsConnection,
  type EventSourceLike,
  invalidationKeys,
  isProjectQueryKey,
  loginPathFor,
  OFFLINE_AFTER_MS,
  projectEventsUrl,
  reconnectDelayMs,
  type SessionCheck,
} from '@/hooks/use-project-events';
import { parseEventFrame } from '@/server/events/schemas';

const PID = '01900000-0000-7000-8000-000000000001';
const JOB_ID = '01900000-0000-7000-8000-000000000002';
const DOC_ID = '01900000-0000-7000-8000-000000000003';
const OTHER_PID = '01900000-0000-7000-8000-000000000009';

const envelope = (data: unknown, projectId = PID) =>
  JSON.stringify({ v: 1, projectId, occurredAt: '2027-01-01T00:00:00.000Z', data });

const docTarget = { type: 'document', id: DOC_ID, docType: 'worldbuilding' } as const;

class FakeEventSource implements EventSourceLike {
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;
  private readonly listeners = new Map<string, ((event: MessageEvent<string>) => void)[]>();

  constructor(readonly url: string) {}

  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  close(): void {
    this.closed = true;
  }

  emit(type: string, id: string, data: string): void {
    const message = { data, lastEventId: id } as MessageEvent<string>;
    for (const listener of this.listeners.get(type) ?? []) listener(message);
  }

  open(): void {
    this.onopen?.(new Event('open'));
  }

  error(): void {
    this.onerror?.(new Event('error'));
  }
}

// 수동 타이머: run(ms)이 시각을 앞당겨 만기된 콜백을 실행한다.
function manualTimers() {
  let now = 0;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    setTimer: (fn: () => void, ms: number) => {
      seq += 1;
      timers.set(seq, { at: now + ms, fn });
      return seq;
    },
    clearTimer: (handle: unknown) => {
      timers.delete(handle as number);
    },
    run(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at <= now) {
          timers.delete(id);
          timer.fn();
        }
      }
    },
    get pending() {
      return [...timers.values()].map((timer) => timer.at - now);
    },
  };
}

function setup(checkSession: () => Promise<SessionCheck> = () => Promise.resolve('ok')) {
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
  const refetch = vi.spyOn(queryClient, 'refetchQueries').mockResolvedValue();
  const sources: FakeEventSource[] = [];
  const statuses: string[] = [];
  const unauthenticated = vi.fn();
  const timers = manualTimers();
  const connection = createProjectEventsConnection({
    projectId: PID,
    queryClient,
    createEventSource: (url) => {
      const source = new FakeEventSource(url);
      sources.push(source);
      return source;
    },
    checkSession,
    onUnauthenticated: unauthenticated,
    onStatus: (status) => statuses.push(status),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  const current = () => {
    const source = sources.at(-1);
    if (source === undefined) throw new Error('no source');
    return source;
  };
  const invalidatedKeys = () => invalidate.mock.calls.map(([filters]) => filters?.queryKey);
  return {
    queryClient,
    invalidate,
    refetch,
    sources,
    statuses,
    unauthenticated,
    timers,
    connection,
    current,
    invalidatedKeys,
  };
}

const entityUpdated = (status: string) =>
  envelope({ entityType: 'document', entityId: DOC_ID, docType: 'worldbuilding', status });

const parsed = (type: string, data: unknown) => {
  const event = parseEventFrame(type, envelope(data));
  if (event === null) throw new Error('unparsable');
  return event;
};

describe('invalidationKeys(08 5.6)', () => {
  it('S-01 08 5.6 entity.updated(document, docType) → project·document·document-versions', () => {
    expect(
      invalidationKeys(
        parsed('entity.updated', {
          entityType: 'document',
          entityId: DOC_ID,
          docType: 'characters',
        }),
        PID,
      ),
    ).toEqual([
      ['project', PID],
      ['document', PID, 'characters'],
      ['document-versions', PID, 'characters'],
    ]);
  });

  it('S-01 08 5.6 entity.updated(episode·project·plan_revision·story_state)', () => {
    expect(
      invalidationKeys(
        parsed('entity.updated', { entityType: 'episode', entityId: DOC_ID, episodeNumber: 3 }),
        PID,
      ),
    ).toEqual([
      ['episodes', PID],
      ['episode', PID, 3],
    ]);
    expect(
      invalidationKeys(parsed('entity.updated', { entityType: 'project', entityId: PID }), PID),
    ).toEqual([['project', PID], ['projects']]);
    expect(
      invalidationKeys(
        parsed('entity.updated', { entityType: 'plan_revision', entityId: DOC_ID }),
        PID,
      ),
    ).toEqual([
      ['plan-revisions', PID],
      ['plan-revision', DOC_ID],
      ['project', PID],
    ]);
    expect(
      invalidationKeys(parsed('entity.updated', { entityType: 'story_state', entityId: PID }), PID),
    ).toEqual([
      ['story-state', PID],
      ['episodes', PID],
      ['episode', PID],
    ]);
  });

  it('S-01 08 5.6 job.* → 대상 엔티티 키 + jobs, copyright_check 성공은 보고서 키 추가, progress는 무효화 없음', () => {
    const base = { jobId: JOB_ID, target: docTarget };
    expect(
      invalidationKeys(
        parsed('job.started', { ...base, jobType: 'document_generation', attempt: 1 }),
        PID,
      ),
    ).toEqual([
      ['project', PID],
      ['document', PID, 'worldbuilding'],
      ['document-versions', PID, 'worldbuilding'],
      ['jobs', PID],
    ]);
    expect(
      invalidationKeys(
        parsed('job.succeeded', { ...base, jobType: 'copyright_check', result: {}, durationMs: 1 }),
        PID,
      ).slice(-2),
    ).toEqual([
      ['copyright-reports', PID],
      ['review-log-summary', PID],
    ]);
    expect(
      invalidationKeys(
        parsed('job.progress', {
          ...base,
          jobType: 'document_generation',
          stage: 'generating',
          percent: 40,
          attempt: 1,
        }),
        PID,
      ),
    ).toEqual([]);
  });

  it('S-01 11 9.1 resync 대상: 두 번째 값이 pid인 키와 id 접두 키, 불변 원문 version은 제외', () => {
    expect(isProjectQueryKey(['episodes', PID, 2], PID)).toBe(true);
    expect(isProjectQueryKey(['plan-revision', DOC_ID], PID)).toBe(true);
    expect(isProjectQueryKey(['copyright-report', DOC_ID], PID)).toBe(true);
    expect(isProjectQueryKey(['version', PID, DOC_ID], PID)).toBe(false);
    expect(isProjectQueryKey(['projects'], PID)).toBe(false);
    expect(isProjectQueryKey(['project', OTHER_PID], PID)).toBe(false);
  });
});

describe('createProjectEventsConnection(11 9.1, 08 5.5)', () => {
  it('S-01 11 9.1 탭당 EventSource 1개, 닫으면 close()', () => {
    const { sources, connection } = setup();
    expect(sources.map((source) => source.url)).toEqual([projectEventsUrl(PID)]);
    connection.close();
    expect(sources[0]?.closed).toBe(true);
  });

  it('S-01 11 9.1 16ms 안의 같은 키는 한 번만 무효화한다', () => {
    const { current, timers, invalidatedKeys } = setup();
    current().emit('entity.updated', '10-0', entityUpdated('draft'));
    current().emit('entity.updated', '10-1', entityUpdated('in_review'));
    expect(invalidatedKeys()).toEqual([]);
    timers.run(16);
    expect(invalidatedKeys()).toEqual([
      ['project', PID],
      ['document', PID, 'worldbuilding'],
      ['document-versions', PID, 'worldbuilding'],
    ]);
  });

  it('S-01 08 5.5-7 마지막 처리 ID 이하(재생 중복)·다른 프로젝트·모르는 형식은 무시한다', () => {
    const { current, timers, invalidate } = setup();
    current().emit('entity.updated', '10-0', entityUpdated('draft'));
    timers.run(16);
    invalidate.mockClear();
    current().emit('entity.updated', '10-0', entityUpdated('draft'));
    current().emit('entity.updated', '9-5', entityUpdated('draft'));
    current().emit(
      'entity.updated',
      '11-0',
      envelope({ entityType: 'project', entityId: OTHER_PID }, OTHER_PID),
    );
    current().emit('entity.updated', '12-0', '{broken');
    timers.run(16);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('S-01 08 5.5-3 resync → 프로젝트 쿼리 전체 무효화, 새 위치부터 다시 센다', () => {
    const { current, timers, invalidate, queryClient } = setup();
    current().emit('entity.updated', '50-0', entityUpdated('draft'));
    current().emit('resync', '20-0', envelope({ reason: 'stream_trimmed' }));
    const [filters] = invalidate.mock.calls.at(-1) ?? [];
    expect(filters?.predicate).toBeTypeOf('function');
    const cache = queryClient.getQueryCache();
    queryClient.setQueryData(['episodes', PID], []);
    queryClient.setQueryData(['version', PID, DOC_ID], {});
    const matched = cache
      .getAll()
      .filter((query) => filters?.predicate?.(query))
      .map((query) => query.queryKey);
    expect(matched).toEqual([['episodes', PID]]);

    invalidate.mockClear();
    current().emit('entity.updated', '21-0', entityUpdated('in_review'));
    timers.run(16);
    expect(invalidate).toHaveBeenCalled();
  });

  it('S-01 08 5.6 job.progress는 J-02 캐시의 progress만 갱신한다', () => {
    const { current, queryClient, invalidate, timers } = setup();
    queryClient.setQueryData(['jobs', PID, { active: true }], {
      items: [{ id: JOB_ID, progress: null }, { id: DOC_ID }],
      nextCursor: null,
    });
    current().emit(
      'job.progress',
      '1-0',
      envelope({
        jobId: JOB_ID,
        jobType: 'document_generation',
        target: docTarget,
        stage: 'generating',
        percent: 40,
        outputChars: 3200,
        attempt: 1,
      }),
    );
    timers.run(16);
    expect(invalidate).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(['jobs', PID, { active: true }])).toEqual({
      items: [
        {
          id: JOB_ID,
          progress: { stage: 'generating', percent: 40, outputChars: 3200, attempt: 1 },
        },
        { id: DOC_ID },
      ],
      nextCursor: null,
    });
  });

  it('S-01 08 5.5-5 재연결 open에서만 jobs·현재 화면 쿼리를 1회 다시 읽는다', () => {
    const { current, invalidatedKeys, refetch, statuses } = setup();
    current().open();
    expect(refetch).not.toHaveBeenCalled();
    current().error();
    current().open();
    expect(invalidatedKeys()).toEqual([['jobs', PID]]);
    expect(refetch).toHaveBeenCalledWith({ type: 'active' });
    expect(statuses).toEqual(['connected', 'reconnecting', 'connected']);
  });

  it('S-01 11 9.1 30초 이상 미연결이면 offline', () => {
    const { current, timers, statuses } = setup();
    current().error();
    timers.run(OFFLINE_AFTER_MS - 1);
    expect(statuses.at(-1)).toBe('reconnecting');
    timers.run(1);
    expect(statuses.at(-1)).toBe('offline');
  });

  it('S-01 08 5.5-4 error 3회 연속 → 세션 401이면 로그인 이동', async () => {
    const { current, unauthenticated, sources } = setup(() => Promise.resolve('unauthenticated'));
    current().error();
    current().error();
    expect(sources[0]?.closed).toBe(false);
    current().error();
    expect(sources[0]?.closed).toBe(true);
    await vi.waitFor(() => {
      expect(unauthenticated).toHaveBeenCalledTimes(1);
    });
    expect(sources).toHaveLength(1);
    expect(loginPathFor('/projects/a b')).toBe('/login?next=%2Fprojects%2Fa%20b');
  });

  it('S-01 08 5.5-4 세션이 살아 있으면 close 후 3→6→12→30초 백오프로 새로 연다', async () => {
    const { current, timers, sources } = setup();
    for (let round = 0; round < 2; round += 1) {
      for (let i = 0; i < 3; i += 1) current().error();
      await vi.waitFor(() => {
        expect(timers.pending).toContain(reconnectDelayMs(round));
      });
      timers.run(reconnectDelayMs(round));
      expect(sources).toHaveLength(round + 2);
    }
    expect([0, 1, 2, 3, 9].map(reconnectDelayMs)).toEqual([3000, 6000, 12000, 30000, 30000]);
  });
});
