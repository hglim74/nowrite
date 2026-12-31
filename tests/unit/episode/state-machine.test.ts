import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { EPISODE_STATUSES, type EpisodeStatus } from '@/db/schema/enums';
import {
  EPISODE_ALLOWED_STATUSES,
  type EpisodeEvent,
  type EpisodeEventType,
  isEpisodeEventAllowed,
  MAX_EPISODE_BODY_CHARS,
  planEpisodeRows,
  TERMINAL_EPISODE_STATUSES,
  transitionEpisode,
  USER_EPISODE_EVENT_TYPES,
} from '@/server/domain/episode';
import type { ErrorCode } from '@/server/errors';

import { parseMarkdownTable, readSpecSection } from '../../helpers/spec-table';
import { makeBeats, makeEpisode, makeEpisodeContext, SAMPLE_EPISODE_EVENTS } from './builders';

const EVENT_TYPES = Object.keys(SAMPLE_EPISODE_EVENTS) as EpisodeEventType[];

describe('TE-00 회차 행 계획(02 5.2, D-655)', () => {
  it.each([
    { existingMaxNumber: 0, newTotal: 100, first: 1, last: 100, length: 100 },
    { existingMaxNumber: 100, newTotal: 120, first: 101, last: 120, length: 20 },
  ])(
    'TE-00 planEpisodeRows $existingMaxNumber → $newTotal은 기존 최대+1부터 새 총 회차까지',
    ({ existingMaxNumber, newTotal, first, last, length }) => {
      const rows = planEpisodeRows({ existingMaxNumber, newTotal });
      expect(rows).toHaveLength(length);
      expect(rows[0]).toBe(first);
      expect(rows.at(-1)).toBe(last);
      expect(rows).toEqual(Array.from({ length }, (_, i) => first + i));
    },
  );

  it.each([
    { existingMaxNumber: 100, newTotal: 100 },
    { existingMaxNumber: 100, newTotal: 80 },
  ])(
    'TE-00 planEpisodeRows 새 총 회차 $newTotal ≤ 기존 최대 $existingMaxNumber이면 빈 배열',
    (input) => {
      expect(planEpisodeRows(input)).toEqual([]);
    },
  );

  it.each([
    { existingMaxNumber: -1, newTotal: 10 },
    { existingMaxNumber: 0, newTotal: 1.5 },
    { existingMaxNumber: Number.NaN, newTotal: 10 },
    { existingMaxNumber: 0, newTotal: -3 },
  ])('TE-00 planEpisodeRows 잘못된 입력($existingMaxNumber, $newTotal)은 throw', (input) => {
    expect(() => planEpisodeRows(input)).toThrow(/0 이상의 정수/);
  });
});

describe('허용 표(02 5.2 현재 상태 열)', () => {
  it('ALLOWED_STATUSES는 모든 이벤트 type을 정의한다', () => {
    expect(new Set(Object.keys(EPISODE_ALLOWED_STATUSES))).toEqual(new Set(EVENT_TYPES));
    expect(EVENT_TYPES).toHaveLength(18);
  });

  it('종료 상태(locked·discarded)는 어떤 이벤트의 허용 상태에도 없다', () => {
    for (const eventType of EVENT_TYPES) {
      for (const status of TERMINAL_EPISODE_STATUSES) {
        expect(isEpisodeEventAllowed(status, eventType)).toBe(false);
      }
    }
  });

  it('USER_EVENT_TYPES는 G-NOJOB을 보는 사용자 이벤트 10종이다(D-662)', () => {
    expect([...USER_EPISODE_EVENT_TYPES].sort()).toEqual(
      [
        'approve_beats',
        'beats_edited',
        'body_edited',
        'body_reverted',
        'generate_beats',
        'lock',
        'regenerate_body',
        'reopen_beats',
        'start_generation',
        'submit_check',
      ].sort(),
    );
  });
});

describe('공통 앞단(02 1.3, D-654)', () => {
  const terminalCombos: [EpisodeStatus, EpisodeEventType][] = TERMINAL_EPISODE_STATUSES.flatMap(
    (status) =>
      EVENT_TYPES.map((eventType): [EpisodeStatus, EpisodeEventType] => [status, eventType]),
  );

  it.each(terminalCombos)(
    'EPISODE_INVALID_TRANSITION 종료 상태 %s에서 %s는 활성 작업이 있어도 먼저 거절한다',
    (status, eventType) => {
      const result = transitionEpisode(
        makeEpisode({ status }),
        SAMPLE_EPISODE_EVENTS[eventType],
        makeEpisodeContext({ hasActiveJob: true }),
      );
      expect(result).toEqual({
        ok: false,
        error: { code: 'EPISODE_INVALID_TRANSITION', details: { status, event: eventType } },
      });
    },
  );

  // 각 사용자 이벤트를 허용 상태 중 첫 번째에서 보낸다. 상태 허용보다 G-NOJOB이 먼저다.
  it.each([...USER_EPISODE_EVENT_TYPES])(
    'JOB_ALREADY_RUNNING 사용자 이벤트 %s + 활성 작업',
    (eventType) => {
      const status = EPISODE_ALLOWED_STATUSES[eventType][0]!;
      const result = transitionEpisode(
        makeEpisode({ status }),
        SAMPLE_EPISODE_EVENTS[eventType],
        makeEpisodeContext({ hasActiveJob: true }),
      );
      expect(result).toEqual({ ok: false, error: { code: 'JOB_ALREADY_RUNNING' } });
    },
  );

  it('JOB_ALREADY_RUNNING은 상태 불허보다 먼저 판정한다(generating + lock)', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'generating' }),
      SAMPLE_EPISODE_EVENTS.lock,
      makeEpisodeContext({ hasActiveJob: true }),
    );
    expect(result).toEqual({ ok: false, error: { code: 'JOB_ALREADY_RUNNING' } });
  });

  it('COPYRIGHT_BLOCKED blocked + lock', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'blocked' }),
      SAMPLE_EPISODE_EVENTS.lock,
      makeEpisodeContext(),
    );
    expect(result).toEqual({ ok: false, error: { code: 'COPYRIGHT_BLOCKED' } });
  });

  it('EPISODE_INVALID_TRANSITION 허용 상태 밖(pending + lock)은 status·event를 details에 담는다', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'pending' }),
      SAMPLE_EPISODE_EVENTS.lock,
      makeEpisodeContext(),
    );
    expect(result).toEqual({
      ok: false,
      error: { code: 'EPISODE_INVALID_TRANSITION', details: { status: 'pending', event: 'lock' } },
    });
  });

  it('EPISODE_INVALID_TRANSITION 워커 이벤트는 활성 작업이 있어도 G-NOJOB을 보지 않는다', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'pending' }),
      SAMPLE_EPISODE_EVENTS.generation_succeeded,
      makeEpisodeContext({ hasActiveJob: true }),
    );
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'EPISODE_INVALID_TRANSITION',
        details: { status: 'pending', event: 'generation_succeeded' },
      },
    });
  });
});

const CLOSED_GATE = {
  open: false,
  blockingDocuments: [{ type: 'worldbuilding' as const, status: 'draft' as const }],
};

describe('TE-01 비트 생성(02 5.2, FR-203)', () => {
  it.each(EPISODE_ALLOWED_STATUSES.generate_beats)(
    'TE-01 %s에서 상태는 그대로 두고 비트 생성 작업을 등록한다',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status }),
        SAMPLE_EPISODE_EVENTS.generate_beats,
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: true,
        value: { next: status, effects: [{ type: 'enqueue_beat_generation' }] },
      });
    },
  );

  it('TE-01 WRITING_GATE_CLOSED 게이트가 닫혀 있으면 막는 문서 목록을 details에 담는다', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'pending' }),
      SAMPLE_EPISODE_EVENTS.generate_beats,
      makeEpisodeContext({ writingGate: CLOSED_GATE }),
    );
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'WRITING_GATE_CLOSED',
        details: { documents: CLOSED_GATE.blockingDocuments },
      },
    });
  });

  it('AC-203-1 TE-01 EPISODE_ORDER_VIOLATION 11화 in_review면 12화 비트 생성 거절(requiredLockedNumber 11)', () => {
    const result = transitionEpisode(
      makeEpisode({ number: 12, status: 'pending' }),
      SAMPLE_EPISODE_EVENTS.generate_beats,
      makeEpisodeContext({ previousEpisode: { status: 'in_review' } }),
    );
    expect(result).toEqual({
      ok: false,
      error: { code: 'EPISODE_ORDER_VIOLATION', details: { requiredLockedNumber: 11 } },
    });
  });

  it('TE-01 EPISODE_ORDER_VIOLATION n−1화 행이 없으면 거절한다(D-661)', () => {
    const result = transitionEpisode(
      makeEpisode({ number: 12, status: 'pending' }),
      SAMPLE_EPISODE_EVENTS.generate_beats,
      makeEpisodeContext({ previousEpisode: null }),
    );
    expect(result).toEqual({
      ok: false,
      error: { code: 'EPISODE_ORDER_VIOLATION', details: { requiredLockedNumber: 11 } },
    });
  });

  it('AC-203-2 TE-01 STORY_STATE_NOT_READY 11화 locked·요약 작업 queued(요약 없음)', () => {
    const result = transitionEpisode(
      makeEpisode({ number: 12, status: 'pending' }),
      SAMPLE_EPISODE_EVENTS.generate_beats,
      makeEpisodeContext({
        storyState: { previousSummaryExists: false, latestAsOfEpisode: 10, summaryFailed: false },
      }),
    );
    expect(result).toEqual({
      ok: false,
      error: { code: 'STORY_STATE_NOT_READY', details: { episodeNumber: 11, failed: false } },
    });
  });

  it('TE-01 STORY_STATE_NOT_READY 요약 작업이 실패했으면 failed true', () => {
    const result = transitionEpisode(
      makeEpisode({ number: 12, status: 'pending' }),
      SAMPLE_EPISODE_EVENTS.generate_beats,
      makeEpisodeContext({
        storyState: { previousSummaryExists: false, latestAsOfEpisode: 10, summaryFailed: true },
      }),
    );
    expect(result).toEqual({
      ok: false,
      error: { code: 'STORY_STATE_NOT_READY', details: { episodeNumber: 11, failed: true } },
    });
  });

  it.each([{ latestAsOfEpisode: 10 }, { latestAsOfEpisode: null }])(
    'TE-01 STORY_STATE_NOT_READY 요약은 있으나 최신 as_of $latestAsOfEpisode < n−1',
    ({ latestAsOfEpisode }) => {
      const result = transitionEpisode(
        makeEpisode({ number: 12, status: 'pending' }),
        SAMPLE_EPISODE_EVENTS.generate_beats,
        makeEpisodeContext({
          storyState: { previousSummaryExists: true, latestAsOfEpisode, summaryFailed: false },
        }),
      );
      expect(result).toEqual({
        ok: false,
        error: { code: 'STORY_STATE_NOT_READY', details: { episodeNumber: 11, failed: false } },
      });
    },
  );

  it.each([11, 12])('AC-203-3 TE-01 11화 요약 있음·as_of %i이면 12화 비트 생성 통과', (asOf) => {
    const result = transitionEpisode(
      makeEpisode({ number: 12, status: 'pending' }),
      SAMPLE_EPISODE_EVENTS.generate_beats,
      makeEpisodeContext({
        storyState: { previousSummaryExists: true, latestAsOfEpisode: asOf, summaryFailed: false },
      }),
    );
    expect(result.ok).toBe(true);
  });

  it('AC-203-4 TE-01 1화는 G-ORDER·G-STATE-READY를 보지 않는다', () => {
    const result = transitionEpisode(
      makeEpisode({ number: 1, status: 'pending' }),
      SAMPLE_EPISODE_EVENTS.generate_beats,
      makeEpisodeContext({
        previousEpisode: null,
        storyState: { previousSummaryExists: false, latestAsOfEpisode: null, summaryFailed: false },
      }),
    );
    expect(result).toEqual({
      ok: true,
      value: { next: 'pending', effects: [{ type: 'enqueue_beat_generation' }] },
    });
  });

  it('TE-01 WRITING_GATE_CLOSED 1화도 게이트는 본다', () => {
    const result = transitionEpisode(
      makeEpisode({ number: 1, status: 'pending' }),
      SAMPLE_EPISODE_EVENTS.generate_beats,
      makeEpisodeContext({ writingGate: CLOSED_GATE, previousEpisode: null }),
    );
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.code).toBe('WRITING_GATE_CLOSED');
  });

  it('TE-01 WRITING_GATE_CLOSED 게이트 닫힘 + 순서 위반이면 게이트가 먼저다', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'pending' }),
      SAMPLE_EPISODE_EVENTS.generate_beats,
      makeEpisodeContext({ writingGate: CLOSED_GATE, previousEpisode: { status: 'editing' } }),
    );
    expect(!result.ok && result.error.code).toBe('WRITING_GATE_CLOSED');
  });

  it('TE-01 EPISODE_ORDER_VIOLATION 순서 위반 + 상태 미준비면 순서가 먼저다', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'pending' }),
      SAMPLE_EPISODE_EVENTS.generate_beats,
      makeEpisodeContext({
        previousEpisode: { status: 'editing' },
        storyState: { previousSummaryExists: false, latestAsOfEpisode: 9, summaryFailed: false },
      }),
    );
    expect(!result.ok && result.error.code).toBe('EPISODE_ORDER_VIOLATION');
  });
});

describe('TE-07 본문 생성 시작(02 5.2, FR-203)', () => {
  const approved = () => makeEpisode({ status: 'beats_approved' });

  it('TE-07 beats_approved → generating, 작업 전 상태 기록과 전체 본문 생성 작업 등록', () => {
    const result = transitionEpisode(
      approved(),
      SAMPLE_EPISODE_EVENTS.start_generation,
      makeEpisodeContext(),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        next: 'generating',
        effects: [
          { type: 'set_pre_job_status', status: 'beats_approved' },
          { type: 'enqueue_episode_generation', mode: 'full' },
        ],
      },
    });
  });

  it('TE-07 WRITING_GATE_CLOSED 게이트가 닫혀 있으면 거절', () => {
    const result = transitionEpisode(
      approved(),
      SAMPLE_EPISODE_EVENTS.start_generation,
      makeEpisodeContext({ writingGate: CLOSED_GATE }),
    );
    expect(result).toEqual({
      ok: false,
      error: { code: 'WRITING_GATE_CLOSED', details: { documents: CLOSED_GATE.blockingDocuments } },
    });
  });

  it('AC-203-1 TE-07 EPISODE_ORDER_VIOLATION 11화 in_review면 12화 본문 생성 거절', () => {
    const result = transitionEpisode(
      approved(),
      SAMPLE_EPISODE_EVENTS.start_generation,
      makeEpisodeContext({ previousEpisode: { status: 'in_review' } }),
    );
    expect(result).toEqual({
      ok: false,
      error: { code: 'EPISODE_ORDER_VIOLATION', details: { requiredLockedNumber: 11 } },
    });
  });

  it('AC-203-2 TE-07 STORY_STATE_NOT_READY 11화 요약 작업이 끝나기 전이면 거절', () => {
    const result = transitionEpisode(
      approved(),
      SAMPLE_EPISODE_EVENTS.start_generation,
      makeEpisodeContext({
        storyState: { previousSummaryExists: false, latestAsOfEpisode: 10, summaryFailed: false },
      }),
    );
    expect(result).toEqual({
      ok: false,
      error: { code: 'STORY_STATE_NOT_READY', details: { episodeNumber: 11, failed: false } },
    });
  });

  it('TE-07 BEATS_INVALID 비트 2개면 count 위반', () => {
    const result = transitionEpisode(
      approved(),
      SAMPLE_EPISODE_EVENTS.start_generation,
      makeEpisodeContext({ currentBeats: makeBeats(2) }),
    );
    expect(result).toEqual({
      ok: false,
      error: { code: 'BEATS_INVALID', details: { violations: [{ code: 'count', actual: 2 }] } },
    });
  });

  it('TE-07 BEATS_INVALID 비트 버전이 없으면 count actual 0', () => {
    const result = transitionEpisode(
      approved(),
      SAMPLE_EPISODE_EVENTS.start_generation,
      makeEpisodeContext({ currentBeats: null }),
    );
    expect(result).toEqual({
      ok: false,
      error: { code: 'BEATS_INVALID', details: { violations: [{ code: 'count', actual: 0 }] } },
    });
  });

  it('TE-07 STORY_STATE_NOT_READY 상태 미준비 + 비트 위반이면 순차 가드가 먼저다', () => {
    const result = transitionEpisode(
      approved(),
      SAMPLE_EPISODE_EVENTS.start_generation,
      makeEpisodeContext({
        storyState: { previousSummaryExists: false, latestAsOfEpisode: 10, summaryFailed: true },
        currentBeats: makeBeats(2),
      }),
    );
    expect(!result.ok && result.error.code).toBe('STORY_STATE_NOT_READY');
  });

  it('AC-203-4 TE-07 1화는 G-ORDER·G-STATE-READY를 보지 않는다', () => {
    const result = transitionEpisode(
      makeEpisode({ number: 1, status: 'beats_approved' }),
      SAMPLE_EPISODE_EVENTS.start_generation,
      makeEpisodeContext({
        previousEpisode: null,
        storyState: { previousSummaryExists: false, latestAsOfEpisode: null, summaryFailed: false },
      }),
    );
    expect(result.ok && result.value.next).toBe('generating');
  });
});

describe('TE-02·TE-03 비트 생성 결과(02 5.2, D-657)', () => {
  it.each(EPISODE_ALLOWED_STATUSES.beats_generation_succeeded)(
    'TE-02 %s → beats_draft, AI 비트 버전 저장과 작업 성공 기록',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status }),
        SAMPLE_EPISODE_EVENTS.beats_generation_succeeded,
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: true,
        value: {
          next: 'beats_draft',
          effects: [
            { type: 'save_beats_version', createdBy: 'ai', source: 'ai_generate' },
            { type: 'mark_job', status: 'succeeded' },
          ],
        },
      });
    },
  );

  it.each<EpisodeStatus>(['generating', 'checking', 'in_review'])(
    'TE-02 EPISODE_INVALID_TRANSITION 요청 시점 상태가 아닌 %s면 거절(D-657)',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status }),
        SAMPLE_EPISODE_EVENTS.beats_generation_succeeded,
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'EPISODE_INVALID_TRANSITION',
          details: { status, event: 'beats_generation_succeeded' },
        },
      });
    },
  );

  it.each([
    { canceled: false, jobStatus: 'failed' },
    { canceled: true, jobStatus: 'canceled' },
  ] as const)(
    'TE-03 canceled $canceled면 상태 그대로, 작업 $jobStatus 기록',
    ({ canceled, jobStatus }) => {
      for (const status of EPISODE_ALLOWED_STATUSES.beats_generation_failed) {
        const result = transitionEpisode(
          makeEpisode({ status }),
          { type: 'beats_generation_failed', canceled },
          makeEpisodeContext(),
        );
        expect(result).toEqual({
          ok: true,
          value: { next: status, effects: [{ type: 'mark_job', status: jobStatus }] },
        });
      }
    },
  );

  it('TE-03 EPISODE_INVALID_TRANSITION generating이면 거절(D-657)', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'generating' }),
      SAMPLE_EPISODE_EVENTS.beats_generation_failed,
      makeEpisodeContext(),
    );
    expect(!result.ok && result.error.code).toBe('EPISODE_INVALID_TRANSITION');
  });
});

describe('TE-05 비트 편집(02 5.2, FR-212)', () => {
  it.each(EPISODE_ALLOWED_STATUSES.beats_edited)(
    'TE-05 %s → beats_draft, 사람 비트 버전 저장',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status }),
        SAMPLE_EPISODE_EVENTS.beats_edited,
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: true,
        value: {
          next: 'beats_draft',
          effects: [{ type: 'save_beats_version', createdBy: 'human', source: 'human_edit' }],
        },
      });
    },
  );

  it('TE-05 게이트가 닫혀 있어도 편집은 허용한다(02 1.5)', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'beats_draft' }),
      SAMPLE_EPISODE_EVENTS.beats_edited,
      makeEpisodeContext({ writingGate: CLOSED_GATE, currentBeats: makeBeats(2) }),
    );
    expect(result.ok && result.value.next).toBe('beats_draft');
  });

  it.each<EpisodeStatus>(['pending', 'in_review'])(
    'TE-05 EPISODE_INVALID_TRANSITION %s에서는 비트를 편집할 수 없다',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status }),
        SAMPLE_EPISODE_EVENTS.beats_edited,
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: false,
        error: { code: 'EPISODE_INVALID_TRANSITION', details: { status, event: 'beats_edited' } },
      });
    },
  );

  it('TE-05 JOB_ALREADY_RUNNING 활성 작업이 있으면 거절', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'beats_draft' }),
      SAMPLE_EPISODE_EVENTS.beats_edited,
      makeEpisodeContext({ hasActiveJob: true }),
    );
    expect(result).toEqual({ ok: false, error: { code: 'JOB_ALREADY_RUNNING' } });
  });
});

describe('TE-06 비트 승인(02 5.2, FR-213)', () => {
  const draft = () =>
    makeEpisode({
      status: 'beats_draft',
      resetReason: {
        reason: 'basis_changed',
        documents: ['worldbuilding'],
        at: '2026-12-30T00:00:00Z',
      },
    });

  it('TE-06 beats_draft → beats_approved, 승인 기록과 리셋 표시 해제', () => {
    const result = transitionEpisode(
      draft(),
      { type: 'approve_beats', reason: '좋음' },
      makeEpisodeContext(),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        next: 'beats_approved',
        effects: [
          { type: 'create_approval', target: 'episode_beats', reason: '좋음' },
          { type: 'clear_reset_reason' },
        ],
      },
    });
  });

  it('TE-06 reason이 없으면 null로 기록한다', () => {
    const result = transitionEpisode(
      draft(),
      SAMPLE_EPISODE_EVENTS.approve_beats,
      makeEpisodeContext(),
    );
    expect(result.ok && result.value.effects[0]).toEqual({
      type: 'create_approval',
      target: 'episode_beats',
      reason: null,
    });
  });

  it('TE-06 순서 위반·상태 미준비여도 G-ORDER·G-STATE-READY는 보지 않는다(전이 표 가드에 없음)', () => {
    const result = transitionEpisode(
      draft(),
      SAMPLE_EPISODE_EVENTS.approve_beats,
      makeEpisodeContext({
        previousEpisode: { status: 'in_review' },
        storyState: { previousSummaryExists: false, latestAsOfEpisode: null, summaryFailed: false },
      }),
    );
    expect(result.ok && result.value.next).toBe('beats_approved');
  });

  it('TE-06 WRITING_GATE_CLOSED 게이트가 닫혀 있으면 거절', () => {
    const result = transitionEpisode(
      draft(),
      SAMPLE_EPISODE_EVENTS.approve_beats,
      makeEpisodeContext({ writingGate: CLOSED_GATE }),
    );
    expect(result).toEqual({
      ok: false,
      error: { code: 'WRITING_GATE_CLOSED', details: { documents: CLOSED_GATE.blockingDocuments } },
    });
  });

  it('TE-06 BEATS_INVALID 비트 7개면 count 위반', () => {
    const result = transitionEpisode(
      draft(),
      SAMPLE_EPISODE_EVENTS.approve_beats,
      makeEpisodeContext({ currentBeats: makeBeats(7) }),
    );
    expect(result).toEqual({
      ok: false,
      error: { code: 'BEATS_INVALID', details: { violations: [{ code: 'count', actual: 7 }] } },
    });
  });

  it('TE-06 BEATS_INVALID 필수 필드가 비면 field_empty 위반', () => {
    const beats = makeBeats(3).map((b, i) => (i === 1 ? { ...b, summary: '  ' } : b));
    const result = transitionEpisode(
      draft(),
      SAMPLE_EPISODE_EVENTS.approve_beats,
      makeEpisodeContext({ currentBeats: beats }),
    );
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'BEATS_INVALID',
        details: { violations: [{ code: 'field_empty', beatIndex: 2, field: 'summary' }] },
      },
    });
  });

  it('TE-06 WRITING_GATE_CLOSED 게이트 닫힘 + 비트 위반이면 게이트가 먼저다', () => {
    const result = transitionEpisode(
      draft(),
      SAMPLE_EPISODE_EVENTS.approve_beats,
      makeEpisodeContext({ writingGate: CLOSED_GATE, currentBeats: makeBeats(2) }),
    );
    expect(!result.ok && result.error.code).toBe('WRITING_GATE_CLOSED');
  });

  it('TE-06 VALIDATION_ERROR reason 2,000자 초과면 거절하고 2,000자는 통과', () => {
    const over = transitionEpisode(
      draft(),
      { type: 'approve_beats', reason: 'a'.repeat(2_001) },
      makeEpisodeContext(),
    );
    expect(over).toEqual({
      ok: false,
      error: {
        code: 'VALIDATION_ERROR',
        details: {
          fields: [{ field: 'reason', code: 'too_big', message: '2000자를 넘을 수 없습니다.' }],
        },
      },
    });
    const max = transitionEpisode(
      draft(),
      { type: 'approve_beats', reason: 'a'.repeat(2_000) },
      makeEpisodeContext(),
    );
    expect(max.ok).toBe(true);
  });

  it('TE-06 JOB_ALREADY_RUNNING 활성 작업이 있으면 게이트보다 먼저 거절', () => {
    const result = transitionEpisode(
      draft(),
      SAMPLE_EPISODE_EVENTS.approve_beats,
      makeEpisodeContext({ hasActiveJob: true, writingGate: CLOSED_GATE }),
    );
    expect(result).toEqual({ ok: false, error: { code: 'JOB_ALREADY_RUNNING' } });
  });

  it.each<EpisodeStatus>(['beats_approved', 'pending'])(
    'TE-06 EPISODE_INVALID_TRANSITION %s에서는 승인할 수 없다(재승인 포함)',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status }),
        SAMPLE_EPISODE_EVENTS.approve_beats,
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: false,
        error: { code: 'EPISODE_INVALID_TRANSITION', details: { status, event: 'approve_beats' } },
      });
    },
  );
});

describe('TE-08 본문 재생성(02 5.2, 08 E-08)', () => {
  const tooBig = (beatCount: number) => ({
    ok: false,
    error: {
      code: 'VALIDATION_ERROR',
      details: {
        fields: [
          {
            field: 'beatIndex',
            code: 'too_big',
            message: `비트 수(${String(beatCount)}) 이하여야 합니다.`,
          },
        ],
      },
    },
  });

  it.each(EPISODE_ALLOWED_STATUSES.regenerate_body)(
    'TE-08 %s → generating, 작업 전 상태 기록과 전체 재생성 작업 등록',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status }),
        { type: 'regenerate_body', mode: 'full' },
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: true,
        value: {
          next: 'generating',
          effects: [
            { type: 'set_pre_job_status', status },
            { type: 'enqueue_episode_generation', mode: 'full' },
          ],
        },
      });
    },
  );

  it.each([1, 4])('TE-08 비트 %i 재생성은 1 ≤ k ≤ 비트 수(4)면 통과한다', (beatIndex) => {
    const result = transitionEpisode(
      makeEpisode({ status: 'editing' }),
      { type: 'regenerate_body', mode: 'beat', beatIndex },
      makeEpisodeContext(),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        next: 'generating',
        effects: [
          { type: 'set_pre_job_status', status: 'editing' },
          { type: 'enqueue_episode_generation', mode: 'beat', beatIndex },
        ],
      },
    });
  });

  it('TE-08 VALIDATION_ERROR 비트 0은 too_small', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'in_review' }),
      { type: 'regenerate_body', mode: 'beat', beatIndex: 0 },
      makeEpisodeContext(),
    );
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'VALIDATION_ERROR',
        details: {
          fields: [{ field: 'beatIndex', code: 'too_small', message: '1 이상이어야 합니다.' }],
        },
      },
    });
  });

  it('TE-08 VALIDATION_ERROR 비트 수(4)를 넘는 5는 too_big', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'in_review' }),
      { type: 'regenerate_body', mode: 'beat', beatIndex: 5 },
      makeEpisodeContext(),
    );
    expect(result).toEqual(tooBig(4));
  });

  it('TE-08 VALIDATION_ERROR 비트 버전이 없으면 비트 수 0으로 본다', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'blocked' }),
      { type: 'regenerate_body', mode: 'beat', beatIndex: 1 },
      makeEpisodeContext({ currentBeats: null }),
    );
    expect(result).toEqual(tooBig(0));
  });

  it.each([{ beatIndex: undefined }, { beatIndex: 1.5 }])(
    'TE-08 VALIDATION_ERROR 비트 단위인데 beatIndex $beatIndex이면 invalid_type',
    ({ beatIndex }) => {
      const result = transitionEpisode(
        makeEpisode({ status: 'in_review' }),
        beatIndex === undefined
          ? { type: 'regenerate_body', mode: 'beat' }
          : { type: 'regenerate_body', mode: 'beat', beatIndex },
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'VALIDATION_ERROR',
          details: {
            fields: [
              { field: 'beatIndex', code: 'invalid_type', message: '비트 번호는 정수여야 합니다.' },
            ],
          },
        },
      });
    },
  );

  it('TE-08 WRITING_GATE_CLOSED 게이트 닫힘 + 비트 번호 위반이면 게이트가 먼저다', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'in_review' }),
      { type: 'regenerate_body', mode: 'beat', beatIndex: 9 },
      makeEpisodeContext({ writingGate: CLOSED_GATE }),
    );
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'WRITING_GATE_CLOSED',
        details: { documents: CLOSED_GATE.blockingDocuments },
      },
    });
  });

  it('TE-08 순서 위반·상태 미준비여도 G-ORDER·G-STATE-READY는 보지 않는다(02 5.2 순차 가드 위치)', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'in_review' }),
      SAMPLE_EPISODE_EVENTS.regenerate_body,
      makeEpisodeContext({
        previousEpisode: { status: 'in_review' },
        storyState: { previousSummaryExists: false, latestAsOfEpisode: null, summaryFailed: false },
      }),
    );
    expect(result.ok).toBe(true);
  });

  it.each<EpisodeStatus>(['in_review', 'generating'])(
    'TE-08 JOB_ALREADY_RUNNING %s에서 활성 작업이 있으면 재생성 거절',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status, preJobStatus: status === 'generating' ? 'in_review' : null }),
        SAMPLE_EPISODE_EVENTS.regenerate_body,
        makeEpisodeContext({ hasActiveJob: true }),
      );
      expect(result).toEqual({ ok: false, error: { code: 'JOB_ALREADY_RUNNING' } });
    },
  );

  it.each<EpisodeStatus>(['beats_approved', 'checking'])(
    'TE-08 EPISODE_INVALID_TRANSITION %s에서는 재생성할 수 없다',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status }),
        SAMPLE_EPISODE_EVENTS.regenerate_body,
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'EPISODE_INVALID_TRANSITION',
          details: { status, event: 'regenerate_body' },
        },
      });
    },
  );
});

describe('TE-09·TE-10 본문 생성 결과(02 5.2, D-657·D-658)', () => {
  const generating = (preJobStatus: EpisodeStatus | null) =>
    makeEpisode({ status: 'generating', preJobStatus });

  it.each([
    { preJobStatus: 'beats_approved', mode: 'full', source: 'ai_generate' },
    { preJobStatus: 'in_review', mode: 'full', source: 'ai_regenerate_full' },
    { preJobStatus: 'editing', mode: 'beat', source: 'ai_regenerate_beat' },
  ] as const)(
    'TE-09 작업 전 $preJobStatus·$mode → checking, 출처 $source 버전 저장과 검사 등록',
    ({ preJobStatus, mode, source }) => {
      const result = transitionEpisode(
        generating(preJobStatus),
        { type: 'generation_succeeded', mode, matchesBlockedHash: false },
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: true,
        value: {
          next: 'checking',
          effects: [
            { type: 'save_episode_version', createdBy: 'ai', source },
            { type: 'clear_pre_job_status' },
            { type: 'mark_job', status: 'succeeded' },
            { type: 'enqueue_episode_checks' },
          ],
        },
      });
    },
  );

  it('TE-09 생성 결과가 차단 해시와 같으면 editing + 경고, 검사는 등록하지 않는다', () => {
    const result = transitionEpisode(
      generating('blocked'),
      { type: 'generation_succeeded', mode: 'full', matchesBlockedHash: true },
      makeEpisodeContext(),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        next: 'editing',
        effects: [
          { type: 'save_episode_version', createdBy: 'ai', source: 'ai_regenerate_full' },
          { type: 'clear_pre_job_status' },
          { type: 'mark_job', status: 'succeeded' },
          { type: 'job_warning', warning: 'blocked_content_unchanged' },
        ],
      },
    });
  });

  it.each<EpisodeStatus>(['in_review', 'checking'])(
    'TE-09 EPISODE_INVALID_TRANSITION %s이면 거절(D-657)',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status }),
        SAMPLE_EPISODE_EVENTS.generation_succeeded,
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'EPISODE_INVALID_TRANSITION',
          details: { status, event: 'generation_succeeded' },
        },
      });
    },
  );

  it.each<EpisodeStatus>(['beats_approved', 'in_review', 'editing', 'blocked'])(
    'TE-10 작업 전 %s로 복귀하고 작업 실패를 기록한다',
    (preJobStatus) => {
      const result = transitionEpisode(
        generating(preJobStatus),
        { type: 'generation_failed', canceled: false },
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: true,
        value: {
          next: preJobStatus,
          effects: [{ type: 'clear_pre_job_status' }, { type: 'mark_job', status: 'failed' }],
        },
      });
    },
  );

  it('TE-10 취소면 작업 canceled로 기록한다', () => {
    const result = transitionEpisode(
      generating('in_review'),
      { type: 'generation_failed', canceled: true },
      makeEpisodeContext(),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        next: 'in_review',
        effects: [{ type: 'clear_pre_job_status' }, { type: 'mark_job', status: 'canceled' }],
      },
    });
  });

  it('TE-10 pre_job_status가 없으면 불변식 위반으로 throw(07 episodes_generating_ck)', () => {
    expect(() =>
      transitionEpisode(
        generating(null),
        SAMPLE_EPISODE_EVENTS.generation_failed,
        makeEpisodeContext(),
      ),
    ).toThrow('pre_job_status가 없습니다');
  });

  it('TE-10 EPISODE_INVALID_TRANSITION editing이면 거절(D-657)', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'editing' }),
      SAMPLE_EPISODE_EVENTS.generation_failed,
      makeEpisodeContext(),
    );
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'EPISODE_INVALID_TRANSITION',
        details: { status: 'editing', event: 'generation_failed' },
      },
    });
  });
});

describe('TE-11·TE-12·TE-13 검사 결과(02 5.2, D-657)', () => {
  const checking = () => makeEpisode({ status: 'checking' });
  const saved = [
    { type: 'save_check_results' },
    { type: 'mark_job', status: 'succeeded' },
  ] as const;

  it.each(['pass', 'warn'] as const)('TE-11 판정 %s → in_review, 결과 저장', (verdict) => {
    const result = transitionEpisode(
      checking(),
      { type: 'checks_completed', verdict, reportVersionId: 'v_current' },
      makeEpisodeContext(),
    );
    expect(result).toEqual({ ok: true, value: { next: 'in_review', effects: [...saved] } });
  });

  it('TE-12 판정 block → blocked, 결과 저장과 차단 해시 등록', () => {
    const result = transitionEpisode(
      checking(),
      { type: 'checks_completed', verdict: 'block', reportVersionId: 'v_current' },
      makeEpisodeContext(),
    );
    expect(result).toEqual({
      ok: true,
      value: { next: 'blocked', effects: [...saved, { type: 'add_blocked_hash' }] },
    });
  });

  it.each(['pass', 'block'] as const)(
    'TE-11·TE-12 보고서 대상 버전 ≠ 현재 버전(%s)이면 상태 그대로 결과만 저장한다(D-657)',
    (verdict) => {
      const result = transitionEpisode(
        checking(),
        { type: 'checks_completed', verdict, reportVersionId: 'v_old' },
        makeEpisodeContext(),
      );
      expect(result).toEqual({ ok: true, value: { next: 'checking', effects: [...saved] } });
    },
  );

  it.each<EpisodeStatus>(['editing', 'in_review'])(
    'TE-11 EPISODE_INVALID_TRANSITION %s이면 거절(D-657)',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status }),
        SAMPLE_EPISODE_EVENTS.checks_completed,
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'EPISODE_INVALID_TRANSITION',
          details: { status, event: 'checks_completed' },
        },
      });
    },
  );

  it.each([
    { canceled: false, status: 'failed' },
    { canceled: true, status: 'canceled' },
  ] as const)(
    'TE-13 검사 실패(canceled $canceled) → editing, 완료된 결과 저장과 작업 $status 기록',
    ({ canceled, status }) => {
      const result = transitionEpisode(
        checking(),
        { type: 'check_failed', canceled },
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: true,
        value: {
          next: 'editing',
          effects: [{ type: 'save_check_results' }, { type: 'mark_job', status }],
        },
      });
    },
  );

  it('TE-13 EPISODE_INVALID_TRANSITION editing이면 거절(D-657)', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'editing' }),
      SAMPLE_EPISODE_EVENTS.check_failed,
      makeEpisodeContext(),
    );
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'EPISODE_INVALID_TRANSITION',
        details: { status: 'editing', event: 'check_failed' },
      },
    });
  });

  it('TE-13 EPISODE_INVALID_TRANSITION 검사 실패 후 확정 요청(editing + lock)은 거절', () => {
    const failed = transitionEpisode(
      checking(),
      SAMPLE_EPISODE_EVENTS.check_failed,
      makeEpisodeContext(),
    );
    expect(failed.ok && failed.value.next).toBe('editing');
    const result = transitionEpisode(
      makeEpisode({ status: 'editing' }),
      SAMPLE_EPISODE_EVENTS.lock,
      makeEpisodeContext(),
    );
    expect(result).toEqual({
      ok: false,
      error: { code: 'EPISODE_INVALID_TRANSITION', details: { status: 'editing', event: 'lock' } },
    });
  });
});

describe('TE-14 본문 편집·되돌리기(02 5.2, 08 E-11·E-12)', () => {
  const humanVersion = { type: 'save_episode_version', createdBy: 'human', source: 'human_edit' };

  it.each(EPISODE_ALLOWED_STATUSES.body_edited)('TE-14 %s → editing, 사람 버전 저장', (status) => {
    const result = transitionEpisode(
      makeEpisode({ status }),
      SAMPLE_EPISODE_EVENTS.body_edited,
      makeEpisodeContext(),
    );
    expect(result).toEqual({ ok: true, value: { next: 'editing', effects: [humanVersion] } });
  });

  it('TE-14 본문 30,000자는 통과한다', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'editing' }),
      { type: 'body_edited', bodyLength: MAX_EPISODE_BODY_CHARS },
      makeEpisodeContext(),
    );
    expect(result).toEqual({ ok: true, value: { next: 'editing', effects: [humanVersion] } });
  });

  it('TE-14 VALIDATION_ERROR 본문 30,001자는 거절(field body)', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'editing' }),
      { type: 'body_edited', bodyLength: MAX_EPISODE_BODY_CHARS + 1 },
      makeEpisodeContext(),
    );
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'VALIDATION_ERROR',
        details: {
          fields: [{ field: 'body', code: 'too_big', message: '30000자를 넘을 수 없습니다.' }],
        },
      },
    });
  });

  it('TE-14 게이트가 닫혀 있어도 편집은 허용한다(02 1.5)', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'in_review' }),
      SAMPLE_EPISODE_EVENTS.body_edited,
      makeEpisodeContext({ writingGate: CLOSED_GATE }),
    );
    expect(result.ok).toBe(true);
  });

  it.each(['body_edited', 'body_reverted'] as const)(
    'TE-14 JOB_ALREADY_RUNNING 활성 작업이 있으면 %s 거절',
    (type) => {
      const result = transitionEpisode(
        makeEpisode({ status: 'editing' }),
        SAMPLE_EPISODE_EVENTS[type],
        makeEpisodeContext({ hasActiveJob: true }),
      );
      expect(result).toEqual({ ok: false, error: { code: 'JOB_ALREADY_RUNNING' } });
    },
  );

  it.each<EpisodeStatus>(['checking', 'beats_approved'])(
    'TE-14 EPISODE_INVALID_TRANSITION %s에서 편집 거절',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status }),
        SAMPLE_EPISODE_EVENTS.body_edited,
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: false,
        error: { code: 'EPISODE_INVALID_TRANSITION', details: { status, event: 'body_edited' } },
      });
    },
  );

  it.each(EPISODE_ALLOWED_STATUSES.body_reverted)(
    'TE-14 %s 되돌리기 → editing, 원본 created_by 복사 버전 저장',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status }),
        { type: 'body_reverted', versionSegments: 4 },
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: true,
        value: {
          next: 'editing',
          effects: [{ type: 'save_episode_version', createdBy: 'copy_original', source: 'revert' }],
        },
      });
    },
  );

  it.each([
    { versionSegments: 3, beats: makeBeats(4), currentBeats: 4 },
    { versionSegments: 5, beats: makeBeats(4), currentBeats: 4 },
    { versionSegments: 4, beats: null, currentBeats: 0 },
  ])(
    'TE-14 EPISODE_VERSION_INCOMPATIBLE 구간 $versionSegments ≠ 비트 $currentBeats면 거절(D-659)',
    ({ versionSegments, beats, currentBeats }) => {
      const result = transitionEpisode(
        makeEpisode({ status: 'in_review' }),
        { type: 'body_reverted', versionSegments },
        makeEpisodeContext({ currentBeats: beats }),
      );
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'EPISODE_VERSION_INCOMPATIBLE',
          details: { versionSegments, currentBeats },
        },
      });
    },
  );
});

describe('TE-15 재검사 제출(02 5.2)', () => {
  const editing = () => makeEpisode({ status: 'editing' });

  it('TE-15 editing → checking, 검사 등록', () => {
    const result = transitionEpisode(
      editing(),
      SAMPLE_EPISODE_EVENTS.submit_check,
      makeEpisodeContext(),
    );
    expect(result).toEqual({
      ok: true,
      value: { next: 'checking', effects: [{ type: 'enqueue_episode_checks' }] },
    });
  });

  it('TE-15 WRITING_GATE_CLOSED 게이트가 닫혀 있으면 거절', () => {
    const result = transitionEpisode(
      editing(),
      SAMPLE_EPISODE_EVENTS.submit_check,
      makeEpisodeContext({ writingGate: CLOSED_GATE }),
    );
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'WRITING_GATE_CLOSED',
        details: { documents: CLOSED_GATE.blockingDocuments },
      },
    });
  });

  it.each([
    { currentVersion: null },
    { currentVersion: { id: 'v_current', charCount: 0, contentHash: 'hash_empty' } },
  ])('TE-15 CONTENT_EMPTY 현재 버전이 없거나 0자면 거절', ({ currentVersion }) => {
    const result = transitionEpisode(
      editing(),
      SAMPLE_EPISODE_EVENTS.submit_check,
      makeEpisodeContext({ currentVersion }),
    );
    expect(result).toEqual({ ok: false, error: { code: 'CONTENT_EMPTY' } });
  });

  it('TE-15 BLOCKED_CONTENT_UNCHANGED 현재 내용 해시가 차단 해시와 같으면 거절', () => {
    const result = transitionEpisode(
      editing(),
      SAMPLE_EPISODE_EVENTS.submit_check,
      makeEpisodeContext({ blockedContentHashes: ['hash_other', 'hash_current'] }),
    );
    expect(result).toEqual({ ok: false, error: { code: 'BLOCKED_CONTENT_UNCHANGED' } });
  });

  it('TE-15 WRITING_GATE_CLOSED 게이트 닫힘 + 빈 본문이면 게이트가 먼저다', () => {
    const result = transitionEpisode(
      editing(),
      SAMPLE_EPISODE_EVENTS.submit_check,
      makeEpisodeContext({ writingGate: CLOSED_GATE, currentVersion: null }),
    );
    expect(result.ok || result.error.code).toBe('WRITING_GATE_CLOSED');
  });

  it('TE-15 CONTENT_EMPTY 빈 본문 + 차단 해시 일치면 빈 본문이 먼저다', () => {
    const result = transitionEpisode(
      editing(),
      SAMPLE_EPISODE_EVENTS.submit_check,
      makeEpisodeContext({
        currentVersion: { id: 'v_current', charCount: 0, contentHash: 'hash_current' },
        blockedContentHashes: ['hash_current'],
      }),
    );
    expect(result).toEqual({ ok: false, error: { code: 'CONTENT_EMPTY' } });
  });

  it('TE-15 JOB_ALREADY_RUNNING 활성 작업이 있으면 게이트보다 먼저 거절', () => {
    const result = transitionEpisode(
      editing(),
      SAMPLE_EPISODE_EVENTS.submit_check,
      makeEpisodeContext({ hasActiveJob: true, writingGate: CLOSED_GATE }),
    );
    expect(result).toEqual({ ok: false, error: { code: 'JOB_ALREADY_RUNNING' } });
  });

  it.each<EpisodeStatus>(['in_review', 'blocked'])(
    'TE-15 EPISODE_INVALID_TRANSITION %s에서 재검사 거절',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status }),
        SAMPLE_EPISODE_EVENTS.submit_check,
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: false,
        error: { code: 'EPISODE_INVALID_TRANSITION', details: { status, event: 'submit_check' } },
      });
    },
  );
});

describe('TE-16 비트 다시 열기(02 5.2)', () => {
  it.each(EPISODE_ALLOWED_STATUSES.reopen_beats)(
    'TE-16 %s → beats_draft, 본문 버전은 보존(효과 없음)',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status }),
        SAMPLE_EPISODE_EVENTS.reopen_beats,
        makeEpisodeContext({ writingGate: CLOSED_GATE }),
      );
      expect(result).toEqual({ ok: true, value: { next: 'beats_draft', effects: [] } });
    },
  );

  it('TE-16 JOB_ALREADY_RUNNING 활성 작업이 있으면 거절', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'in_review' }),
      SAMPLE_EPISODE_EVENTS.reopen_beats,
      makeEpisodeContext({ hasActiveJob: true }),
    );
    expect(result).toEqual({ ok: false, error: { code: 'JOB_ALREADY_RUNNING' } });
  });

  it.each<EpisodeStatus>(['beats_approved', 'checking'])(
    'TE-16 EPISODE_INVALID_TRANSITION %s에서 거절',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status }),
        SAMPLE_EPISODE_EVENTS.reopen_beats,
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: false,
        error: { code: 'EPISODE_INVALID_TRANSITION', details: { status, event: 'reopen_beats' } },
      });
    },
  );
});

describe('TE-17 확정(02 5.2, FR-250)', () => {
  const inReview = () => makeEpisode({ status: 'in_review' });
  const lockEffects = (reason: string | null, copyrightReportId = 'report_1') => [
    { type: 'set_locked', versionId: 'v_current' },
    { type: 'create_approval', target: 'episode', reason, copyrightReportId },
    { type: 'enqueue_episode_summary' },
  ];
  const warnContext = () =>
    makeEpisodeContext({ latestReport: { id: 'report_w', verdict: 'warn' } });

  it('AC-250-1 TE-17 판정 pass + 사유 없음 → locked, Approval.reason = null, 요약 작업 등록', () => {
    const result = transitionEpisode(inReview(), SAMPLE_EPISODE_EVENTS.lock, makeEpisodeContext());
    expect(result).toEqual({ ok: true, value: { next: 'locked', effects: lockEffects(null) } });
  });

  it('TE-17 판정 pass + 사유 2,000자는 통과한다', () => {
    const reason = '가'.repeat(2_000);
    const result = transitionEpisode(inReview(), { type: 'lock', reason }, makeEpisodeContext());
    expect(result).toEqual({ ok: true, value: { next: 'locked', effects: lockEffects(reason) } });
  });

  it('TE-17 판정 warn + trim 후 10자 사유는 통과한다', () => {
    const reason = `  ${'가'.repeat(10)}  `;
    expect(reason.trim()).toHaveLength(10);
    const result = transitionEpisode(inReview(), { type: 'lock', reason }, warnContext());
    expect(result).toEqual({
      ok: true,
      value: { next: 'locked', effects: lockEffects(reason, 'report_w') },
    });
  });

  it.each([
    { label: '사유 "확인"', reason: '확인' },
    { label: '사유 없음', reason: undefined },
    { label: 'trim 후 9자', reason: `   ${'가'.repeat(9)}   ` },
  ])('AC-250-2 TE-17 WARN_REASON_REQUIRED 판정 warn + $label', ({ reason }) => {
    const event =
      reason === undefined ? { type: 'lock' as const } : { type: 'lock' as const, reason };
    const result = transitionEpisode(inReview(), event, warnContext());
    expect(result).toEqual({ ok: false, error: { code: 'WARN_REASON_REQUIRED' } });
  });

  it.each(['pass', 'warn'] as const)(
    'TE-17 VALIDATION_ERROR 판정 %s + 사유 2,001자는 거절(field reason)',
    (verdict) => {
      const result = transitionEpisode(
        inReview(),
        { type: 'lock', reason: '가'.repeat(2_001) },
        makeEpisodeContext({ latestReport: { id: 'report_1', verdict } }),
      );
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'VALIDATION_ERROR',
          details: {
            fields: [{ field: 'reason', code: 'too_big', message: '2000자를 넘을 수 없습니다.' }],
          },
        },
      });
    },
  );

  it('TE-17 COPYRIGHT_REPORT_MISSING 현재 버전 대상 보고서가 없으면 거절', () => {
    const result = transitionEpisode(
      inReview(),
      SAMPLE_EPISODE_EVENTS.lock,
      makeEpisodeContext({ latestReport: null }),
    );
    expect(result).toEqual({ ok: false, error: { code: 'COPYRIGHT_REPORT_MISSING' } });
  });

  it('TE-17 COPYRIGHT_BLOCKED 최신 보고서 판정이 block이면 거절', () => {
    const result = transitionEpisode(
      inReview(),
      { type: 'lock', reason: '충분히 긴 확정 사유입니다' },
      makeEpisodeContext({ latestReport: { id: 'report_b', verdict: 'block' } }),
    );
    expect(result).toEqual({ ok: false, error: { code: 'COPYRIGHT_BLOCKED' } });
  });

  it('AC-250-5 TE-17 COPYRIGHT_BLOCKED blocked에서 확정 요청', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'blocked' }),
      SAMPLE_EPISODE_EVENTS.lock,
      makeEpisodeContext({ latestReport: { id: 'report_b', verdict: 'block' } }),
    );
    expect(result).toEqual({ ok: false, error: { code: 'COPYRIGHT_BLOCKED' } });
  });

  it.each([
    { currentVersion: null },
    { currentVersion: { id: 'v_current', charCount: 0, contentHash: 'hash_empty' } },
  ])('TE-17 CONTENT_EMPTY 현재 버전이 없거나 0자면 거절', ({ currentVersion }) => {
    const result = transitionEpisode(
      inReview(),
      SAMPLE_EPISODE_EVENTS.lock,
      makeEpisodeContext({ currentVersion, latestReport: null }),
    );
    expect(result).toEqual({ ok: false, error: { code: 'CONTENT_EMPTY' } });
  });

  it('TE-17 WRITING_GATE_CLOSED 게이트가 닫혀 있으면 순차 가드보다 먼저 거절', () => {
    const result = transitionEpisode(
      inReview(),
      SAMPLE_EPISODE_EVENTS.lock,
      makeEpisodeContext({ writingGate: CLOSED_GATE, previousEpisode: { status: 'in_review' } }),
    );
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'WRITING_GATE_CLOSED',
        details: { documents: CLOSED_GATE.blockingDocuments },
      },
    });
  });

  it.each([{ previousEpisode: { status: 'in_review' as const } }, { previousEpisode: null }])(
    'AC-250-3 TE-17 EPISODE_ORDER_VIOLATION 11화 미확정에서 12화 확정 요청',
    ({ previousEpisode }) => {
      const result = transitionEpisode(
        inReview(),
        SAMPLE_EPISODE_EVENTS.lock,
        makeEpisodeContext({ previousEpisode, currentVersion: null, latestReport: null }),
      );
      expect(result).toEqual({
        ok: false,
        error: { code: 'EPISODE_ORDER_VIOLATION', details: { requiredLockedNumber: 11 } },
      });
    },
  );

  it('TE-17 1화는 이전 회차 없이 확정한다(G-ORDER n = 1)', () => {
    const result = transitionEpisode(
      makeEpisode({ number: 1, status: 'in_review' }),
      SAMPLE_EPISODE_EVENTS.lock,
      makeEpisodeContext({ previousEpisode: null }),
    );
    expect(result.ok && result.value.next).toBe('locked');
  });

  it('TE-17 G-STATE-READY는 확정에 쓰지 않는다(n−1화 요약 실패여도 확정 가능)', () => {
    const result = transitionEpisode(
      inReview(),
      SAMPLE_EPISODE_EVENTS.lock,
      makeEpisodeContext({
        storyState: { previousSummaryExists: false, latestAsOfEpisode: 10, summaryFailed: true },
      }),
    );
    expect(result.ok && result.value.next).toBe('locked');
  });

  it('TE-17 JOB_ALREADY_RUNNING 활성 작업이 있으면 게이트보다 먼저 거절', () => {
    const result = transitionEpisode(
      inReview(),
      SAMPLE_EPISODE_EVENTS.lock,
      makeEpisodeContext({ hasActiveJob: true, writingGate: CLOSED_GATE }),
    );
    expect(result).toEqual({ ok: false, error: { code: 'JOB_ALREADY_RUNNING' } });
  });

  it.each<EpisodeStatus>(['editing', 'beats_approved', 'checking'])(
    'TE-17 EPISODE_INVALID_TRANSITION %s에서 확정 거절',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status }),
        SAMPLE_EPISODE_EVENTS.lock,
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: false,
        error: { code: 'EPISODE_INVALID_TRANSITION', details: { status, event: 'lock' } },
      });
    },
  );
});

describe('FR-251 확정 취소 없음(02 5.1, D-654)', () => {
  // AC-251-1: 본문 저장·비트 저장·재생성·되돌리기·비트 다시 열기.
  const editRequests: EpisodeEventType[] = [
    'body_edited',
    'beats_edited',
    'regenerate_body',
    'body_reverted',
    'reopen_beats',
  ];

  it.each(
    editRequests.flatMap((eventType) =>
      [false, true].map((active) => [eventType, active] as const),
    ),
  )(
    'AC-251-1 EPISODE_INVALID_TRANSITION locked 12화 %s 거절(활성 요약 작업 %s)',
    (eventType, hasActiveJob) => {
      const result = transitionEpisode(
        makeEpisode({ status: 'locked' }),
        SAMPLE_EPISODE_EVENTS[eventType],
        makeEpisodeContext({ hasActiveJob }),
      );
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'EPISODE_INVALID_TRANSITION',
          details: { status: 'locked', event: eventType },
        },
      });
    },
  );

  it.each(
    TERMINAL_EPISODE_STATUSES.flatMap((status) =>
      [...USER_EPISODE_EVENT_TYPES].map((eventType) => [status, eventType] as const),
    ),
  )('EPISODE_INVALID_TRANSITION %s에서 사용자 쓰기 이벤트 %s 거절', (status, eventType) => {
    const result = transitionEpisode(
      makeEpisode({ status }),
      SAMPLE_EPISODE_EVENTS[eventType],
      makeEpisodeContext(),
    );
    expect(result).toEqual({
      ok: false,
      error: { code: 'EPISODE_INVALID_TRANSITION', details: { status, event: eventType } },
    });
  });

  it('AC-251-2 잠금 해제 API 경로가 없고 종료 상태에서 나가는 전이가 없다', () => {
    const routes = globSync('src/app/api/**/route.ts');
    expect(routes.length).toBeGreaterThan(0);
    expect(routes.filter((route) => /unlock/i.test(route))).toEqual([]);
    for (const statuses of Object.values(EPISODE_ALLOWED_STATUSES)) {
      expect(statuses).not.toContain('locked');
      expect(statuses).not.toContain('discarded');
    }
  });
});

describe('TE-18 근거 문서 변경 리셋(02 5.2, D-656)', () => {
  it.each(EPISODE_ALLOWED_STATUSES.document_approved_content_changed)(
    'TE-18 %s → beats_draft, 리셋 표시',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status }),
        {
          type: 'document_approved_content_changed',
          documents: ['characters', 'worldbuilding'],
        },
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: true,
        value: {
          next: 'beats_draft',
          effects: [{ type: 'set_reset_reason', documents: ['characters', 'worldbuilding'] }],
        },
      });
    },
  );

  it('TE-18 허용 상태는 beats_approved·in_review·editing·blocked 4개다', () => {
    expect([...EPISODE_ALLOWED_STATUSES.document_approved_content_changed].sort()).toEqual(
      ['beats_approved', 'blocked', 'editing', 'in_review'].sort(),
    );
  });

  it.each(['pending', 'beats_draft', 'generating', 'checking'] as const)(
    'EPISODE_INVALID_TRANSITION TE-18 %s는 리셋 대상이 아니다',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status, preJobStatus: status === 'generating' ? 'in_review' : null }),
        SAMPLE_EPISODE_EVENTS.document_approved_content_changed,
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'EPISODE_INVALID_TRANSITION',
          details: { status, event: 'document_approved_content_changed' },
        },
      });
    },
  );

  it('TE-18 시스템 이벤트는 활성 작업이 있어도 G-NOJOB을 보지 않는다', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'in_review' }),
      SAMPLE_EPISODE_EVENTS.document_approved_content_changed,
      makeEpisodeContext({ hasActiveJob: true }),
    );
    expect(result.ok).toBe(true);
  });

  it('TE-18 바뀐 문서 목록이 비면 불변식 위반으로 throw한다', () => {
    expect(() =>
      transitionEpisode(
        makeEpisode({ status: 'editing' }),
        { type: 'document_approved_content_changed', documents: [] },
        makeEpisodeContext(),
      ),
    ).toThrow(/바뀐 문서 목록/);
  });
});

describe('TE-19·TE-20 회차 조정 줄이기(02 5.2, D-655)', () => {
  const TE19_STATUSES = [
    'beats_draft',
    'beats_approved',
    'in_review',
    'editing',
    'blocked',
  ] as const;

  it('TE-19·TE-20 허용 상태는 pending + TE-19 5상태다', () => {
    expect([...EPISODE_ALLOWED_STATUSES.plan_revision_approved].sort()).toEqual(
      ['pending', ...TE19_STATUSES].sort(),
    );
  });

  it.each(TE19_STATUSES)('TE-19 12화 %s, 새 총 회차 10 → discarded', (status) => {
    const result = transitionEpisode(
      makeEpisode({ status }),
      { type: 'plan_revision_approved', planRevisionId: 'pr_7', newTotal: 10 },
      makeEpisodeContext(),
    );
    expect(result).toEqual({
      ok: true,
      value: { next: 'discarded', effects: [{ type: 'discard', planRevisionId: 'pr_7' }] },
    });
  });

  it('TE-20 12화 pending, 새 총 회차 11 → 행 삭제', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'pending', currentBeatsVersionId: null, currentVersionId: null }),
      { type: 'plan_revision_approved', planRevisionId: 'pr_7', newTotal: 11 },
      makeEpisodeContext(),
    );
    expect(result).toEqual({
      ok: true,
      value: { next: 'pending', effects: [{ type: 'delete_episode' }] },
    });
  });

  it.each(
    (['pending', ...TE19_STATUSES] as const).flatMap((status) =>
      [12, 20].map((newTotal) => [status, newTotal] as const),
    ),
  )(
    'EPISODE_INVALID_TRANSITION TE-19·TE-20 12화 %s, 새 총 회차 %d이면 대상이 아니다',
    (status, newTotal) => {
      const result = transitionEpisode(
        makeEpisode({ status }),
        { type: 'plan_revision_approved', planRevisionId: 'pr_7', newTotal },
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'EPISODE_INVALID_TRANSITION',
          details: { status, event: 'plan_revision_approved', number: 12 },
        },
      });
    },
  );

  it.each(['generating', 'checking'] as const)(
    'EPISODE_INVALID_TRANSITION TE-19 작업 중(%s) 회차는 폐기하지 않는다',
    (status) => {
      const result = transitionEpisode(
        makeEpisode({ status, preJobStatus: status === 'generating' ? 'in_review' : null }),
        SAMPLE_EPISODE_EVENTS.plan_revision_approved,
        makeEpisodeContext({ hasActiveJob: true }),
      );
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'EPISODE_INVALID_TRANSITION',
          details: { status, event: 'plan_revision_approved' },
        },
      });
    },
  );

  it('TE-19 시스템 이벤트는 활성 작업이 있어도 G-NOJOB을 보지 않는다', () => {
    const result = transitionEpisode(
      makeEpisode({ status: 'editing' }),
      SAMPLE_EPISODE_EVENTS.plan_revision_approved,
      makeEpisodeContext({ hasActiveJob: true }),
    );
    expect(result.ok).toBe(true);
  });
});

describe('미정의 (상태, 이벤트) 조합 전수(14 4.1)', () => {
  const ALL_STATUSES = EPISODE_STATUSES;
  const undefinedCombos = ALL_STATUSES.flatMap((status) =>
    EVENT_TYPES.filter(
      (eventType) =>
        !isEpisodeEventAllowed(status, eventType) &&
        !(status === 'blocked' && eventType === 'lock'),
    ).map((eventType) => [status, eventType] as const),
  );

  it('미정의 조합이 존재하고 허용 조합과 합쳐 전체 상태 × 이벤트를 덮는다', () => {
    const allowed = ALL_STATUSES.flatMap((status) =>
      EVENT_TYPES.filter((eventType) => isEpisodeEventAllowed(status, eventType)),
    );
    // blocked + lock은 COPYRIGHT_BLOCKED로 따로 다룬다.
    expect(undefinedCombos.length + allowed.length + 1).toBe(
      ALL_STATUSES.length * EVENT_TYPES.length,
    );
  });

  it.each(undefinedCombos)(
    'EPISODE_INVALID_TRANSITION %s + %s(활성 작업 없음)',
    (status, eventType) => {
      const result = transitionEpisode(
        makeEpisode({ status, preJobStatus: status === 'generating' ? 'in_review' : null }),
        SAMPLE_EPISODE_EVENTS[eventType],
        makeEpisodeContext(),
      );
      expect(result).toEqual({
        ok: false,
        error: { code: 'EPISODE_INVALID_TRANSITION', details: { status, event: eventType } },
      });
    },
  );

  const workerSystemEvents = EVENT_TYPES.filter(
    (eventType) => !USER_EPISODE_EVENT_TYPES.has(eventType),
  );

  it('워커·시스템 이벤트는 8종이다', () => {
    expect(workerSystemEvents).toHaveLength(8);
  });

  it.each(
    workerSystemEvents.flatMap((eventType) =>
      EPISODE_ALLOWED_STATUSES[eventType].map((status) => [eventType, status] as const),
    ),
  )('워커·시스템 이벤트 %s(%s)는 활성 작업이 있어도 G-NOJOB을 보지 않는다', (eventType, status) => {
    const result = transitionEpisode(
      makeEpisode({ status, preJobStatus: status === 'generating' ? 'in_review' : null }),
      SAMPLE_EPISODE_EVENTS[eventType],
      makeEpisodeContext({ hasActiveJob: true }),
    );
    expect(result.ok).toBe(true);
  });
});

const errorOf = (result: ReturnType<typeof transitionEpisode>) => (result.ok ? null : result.error);

describe('명세 대조(02 5.2 전이 표, D-620)', () => {
  const rows = parseMarkdownTable(readSpecSection('spec/02-state-machines.md', '### 5.2'));
  const rowById = new Map(rows.map((row) => [row[0]!, row]));
  const statusCodes = (cell: string): EpisodeStatus[] =>
    [...cell.matchAll(/`([a-z_]+)`/g)]
      .map((m) => m[1]!)
      .filter((code): code is EpisodeStatus =>
        (EPISODE_STATUSES as readonly string[]).includes(code),
      );

  // "TE-01 요청 시점과 같은 상태"는 참조한 행의 상태로 푼다(D-657).
  const rowStatuses = (row: readonly string[]): EpisodeStatus[] => {
    const cell = row[1]!;
    const ref = /^(TE-\d{2}) 요청 시점과 같은 상태$/.exec(cell)?.[1];
    return ref ? statusCodes(rowById.get(ref)![1]!) : statusCodes(cell);
  };

  // 되돌리기(`body_reverted`)는 TE-14의 별도 이벤트다(D-652).
  const rowEvents = (row: readonly string[]): EpisodeEventType[] => {
    const events = [...row[2]!.matchAll(/`([a-z_]+)`/g)]
      .map((m) => m[1]!)
      .filter((code): code is EpisodeEventType => (EVENT_TYPES as string[]).includes(code));
    return row[0] === 'TE-14' ? [...events, 'body_reverted'] : events;
  };

  // TE-04는 표에 없다(02 5.2).
  const expectedIds = Array.from(
    { length: 21 },
    (_, i) => `TE-${String(i).padStart(2, '0')}`,
  ).filter((id) => id !== 'TE-04');

  it('D-620 전이 표 행 ID 집합은 TE-00~TE-03, TE-05~TE-20이다', () => {
    expect(rows.map((row) => row[0])).toEqual(expectedIds);
  });

  it('D-620 전이 표의 모든 행 ID에 테스트 이름이 1개 이상 있다', () => {
    const source = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    const tested = new Set(
      [...source.matchAll(/'((?:TE-\d{2}(?: |·))+)/g)].flatMap((m) =>
        m[1]!.trim().split(/[ ·]/).filter(Boolean),
      ),
    );
    expect(expectedIds.filter((id) => !tested.has(id))).toEqual([]);
    expect([...tested].filter((id) => !expectedIds.includes(id))).toEqual([]);
  });

  it('D-620 행 TE-00만 현재 상태가 없다(planEpisodeRows로 상태 머신 밖)', () => {
    expect(rows.filter((row) => rowStatuses(row).length === 0).map((row) => row[0])).toEqual([
      'TE-00',
    ]);
    expect(statusCodes(rows[0]![4]!)).toEqual(['pending']);
  });

  it('D-620 이벤트별 현재 상태 집합이 ALLOWED_STATUSES와 같다', () => {
    const fromSpec = new Map<EpisodeEventType, Set<EpisodeStatus>>();
    for (const row of rows) {
      for (const eventType of rowEvents(row)) {
        const set = fromSpec.get(eventType) ?? new Set<EpisodeStatus>();
        for (const status of rowStatuses(row)) set.add(status);
        fromSpec.set(eventType, set);
      }
    }
    expect(new Set(fromSpec.keys())).toEqual(new Set(EVENT_TYPES));
    for (const eventType of EVENT_TYPES) {
      expect([...fromSpec.get(eventType)!].sort(), eventType).toEqual(
        [...EPISODE_ALLOWED_STATUSES[eventType]].sort(),
      );
    }
  });
});

describe('가드 실패 행렬(02 5.2 가드 열, 14 4.1, D-624)', () => {
  interface GuardCase {
    row: string;
    guard: string;
    code: ErrorCode;
    run: () => ReturnType<typeof transitionEpisode>;
  }

  const run =
    (
      status: EpisodeStatus,
      event: EpisodeEvent,
      ctx: Parameters<typeof makeEpisodeContext>[0] = {},
      number = 12,
    ) =>
    () =>
      transitionEpisode(makeEpisode({ status, number }), event, makeEpisodeContext(ctx));

  const busy = { hasActiveJob: true };
  const closedGate = { writingGate: CLOSED_GATE };
  const orderBroken = { previousEpisode: { status: 'in_review' as const } };
  const stateNotReady = {
    storyState: { previousSummaryExists: false, latestAsOfEpisode: 10, summaryFailed: true },
  };
  const tooFewBeats = { currentBeats: makeBeats(2) };
  const emptyVersion = { currentVersion: { id: 'v_current', charCount: 0, contentHash: 'h0' } };
  const ev = SAMPLE_EPISODE_EVENTS;

  const cases: GuardCase[] = [
    {
      row: 'TE-01',
      guard: 'G-NOJOB',
      code: 'JOB_ALREADY_RUNNING',
      run: run('pending', ev.generate_beats, busy),
    },
    {
      row: 'TE-01',
      guard: 'G-GATE',
      code: 'WRITING_GATE_CLOSED',
      run: run('pending', ev.generate_beats, closedGate),
    },
    {
      row: 'TE-01',
      guard: 'G-ORDER',
      code: 'EPISODE_ORDER_VIOLATION',
      run: run('pending', ev.generate_beats, orderBroken),
    },
    {
      row: 'TE-01',
      guard: 'G-STATE-READY',
      code: 'STORY_STATE_NOT_READY',
      run: run('pending', ev.generate_beats, stateNotReady),
    },
    {
      row: 'TE-05',
      guard: 'G-NOJOB',
      code: 'JOB_ALREADY_RUNNING',
      run: run('beats_draft', ev.beats_edited, busy),
    },
    {
      row: 'TE-06',
      guard: 'G-NOJOB',
      code: 'JOB_ALREADY_RUNNING',
      run: run('beats_draft', ev.approve_beats, busy),
    },
    {
      row: 'TE-06',
      guard: 'G-GATE',
      code: 'WRITING_GATE_CLOSED',
      run: run('beats_draft', ev.approve_beats, closedGate),
    },
    {
      row: 'TE-06',
      guard: 'G-BEATS',
      code: 'BEATS_INVALID',
      run: run('beats_draft', ev.approve_beats, tooFewBeats),
    },
    {
      row: 'TE-07',
      guard: 'G-NOJOB',
      code: 'JOB_ALREADY_RUNNING',
      run: run('beats_approved', ev.start_generation, busy),
    },
    {
      row: 'TE-07',
      guard: 'G-GATE',
      code: 'WRITING_GATE_CLOSED',
      run: run('beats_approved', ev.start_generation, closedGate),
    },
    {
      row: 'TE-07',
      guard: 'G-ORDER',
      code: 'EPISODE_ORDER_VIOLATION',
      run: run('beats_approved', ev.start_generation, orderBroken),
    },
    {
      row: 'TE-07',
      guard: 'G-STATE-READY',
      code: 'STORY_STATE_NOT_READY',
      run: run('beats_approved', ev.start_generation, stateNotReady),
    },
    {
      row: 'TE-07',
      guard: 'G-BEATS',
      code: 'BEATS_INVALID',
      run: run('beats_approved', ev.start_generation, tooFewBeats),
    },
    {
      row: 'TE-08',
      guard: 'G-NOJOB',
      code: 'JOB_ALREADY_RUNNING',
      run: run('in_review', ev.regenerate_body, busy),
    },
    {
      row: 'TE-08',
      guard: 'G-GATE',
      code: 'WRITING_GATE_CLOSED',
      run: run('in_review', ev.regenerate_body, closedGate),
    },
    {
      row: 'TE-08',
      guard: '비트 번호 범위',
      code: 'VALIDATION_ERROR',
      run: run('in_review', { type: 'regenerate_body', mode: 'beat', beatIndex: 5 }),
    },
    {
      row: 'TE-14',
      guard: 'G-NOJOB',
      code: 'JOB_ALREADY_RUNNING',
      run: run('editing', ev.body_edited, busy),
    },
    {
      row: 'TE-14',
      guard: '본문 길이',
      code: 'VALIDATION_ERROR',
      run: run('editing', { type: 'body_edited', bodyLength: MAX_EPISODE_BODY_CHARS + 1 }),
    },
    {
      row: 'TE-14',
      guard: 'EPISODE_VERSION_INCOMPATIBLE',
      code: 'EPISODE_VERSION_INCOMPATIBLE',
      run: run('editing', { type: 'body_reverted', versionSegments: 3 }),
    },
    {
      row: 'TE-15',
      guard: 'G-NOJOB',
      code: 'JOB_ALREADY_RUNNING',
      run: run('editing', ev.submit_check, busy),
    },
    {
      row: 'TE-15',
      guard: 'G-GATE',
      code: 'WRITING_GATE_CLOSED',
      run: run('editing', ev.submit_check, closedGate),
    },
    {
      row: 'TE-15',
      guard: 'G-NONEMPTY',
      code: 'CONTENT_EMPTY',
      run: run('editing', ev.submit_check, emptyVersion),
    },
    {
      row: 'TE-15',
      guard: 'G-NOT-BLOCKED-HASH',
      code: 'BLOCKED_CONTENT_UNCHANGED',
      run: run('editing', ev.submit_check, { blockedContentHashes: ['hash_current'] }),
    },
    {
      row: 'TE-16',
      guard: 'G-NOJOB',
      code: 'JOB_ALREADY_RUNNING',
      run: run('blocked', ev.reopen_beats, busy),
    },
    {
      row: 'TE-17',
      guard: 'G-NOJOB',
      code: 'JOB_ALREADY_RUNNING',
      run: run('in_review', ev.lock, busy),
    },
    {
      row: 'TE-17',
      guard: 'G-GATE',
      code: 'WRITING_GATE_CLOSED',
      run: run('in_review', ev.lock, closedGate),
    },
    {
      row: 'TE-17',
      guard: 'G-ORDER',
      code: 'EPISODE_ORDER_VIOLATION',
      run: run('in_review', ev.lock, orderBroken),
    },
    {
      row: 'TE-17',
      guard: 'G-NONEMPTY',
      code: 'CONTENT_EMPTY',
      run: run('in_review', ev.lock, emptyVersion),
    },
    {
      row: 'TE-17',
      guard: 'G-REPORT',
      code: 'COPYRIGHT_REPORT_MISSING',
      run: run('in_review', ev.lock, { latestReport: null }),
    },
    {
      row: 'TE-17',
      guard: 'G-REPORT(block)',
      code: 'COPYRIGHT_BLOCKED',
      run: run('in_review', ev.lock, { latestReport: { id: 'report_1', verdict: 'block' } }),
    },
    {
      row: 'TE-17',
      guard: 'blocked 상태',
      code: 'COPYRIGHT_BLOCKED',
      run: run('blocked', ev.lock),
    },
    {
      row: 'TE-17',
      guard: 'G-REASON',
      code: 'WARN_REASON_REQUIRED',
      run: run('in_review', ev.lock, { latestReport: { id: 'report_1', verdict: 'warn' } }),
    },
    {
      row: 'TE-17',
      guard: 'G-REASON(2,000자)',
      code: 'VALIDATION_ERROR',
      run: run(
        'in_review',
        { type: 'lock', reason: 'a'.repeat(2_001) },
        { latestReport: { id: 'report_1', verdict: 'warn' } },
      ),
    },
    {
      row: 'TE-19',
      guard: '회차 번호 > 새 총 회차',
      code: 'EPISODE_INVALID_TRANSITION',
      run: run('editing', { type: 'plan_revision_approved', planRevisionId: 'pr_1', newTotal: 12 }),
    },
    {
      row: 'TE-20',
      guard: '회차 번호 > 새 총 회차',
      code: 'EPISODE_INVALID_TRANSITION',
      run: run('pending', { type: 'plan_revision_approved', planRevisionId: 'pr_1', newTotal: 20 }),
    },
  ];

  it.each(cases.map((c) => [c.row, c.code, c.guard, c] as const))(
    '%s %s 가드 %s 하나만 실패하면 그 코드를 낸다',
    (_row, code, _guard, c) => {
      expect(errorOf(c.run())?.code).toBe(code);
    },
  );

  // 명세 가드 열의 가드 ID(`G-*`)·직접 적힌 에러 코드를 행마다 뽑아 행렬이 모두 덮는지 본다.
  it('D-624 전이 표 가드 열의 가드 ID·에러 코드마다 행렬 케이스가 1개 이상 있다', () => {
    const rows = parseMarkdownTable(readSpecSection('spec/02-state-machines.md', '### 5.2'));
    const missing = rows.flatMap((row) => {
      const tokens = new Set(
        [...row[3]!.matchAll(/`(G-[A-Z-]+|[A-Z][A-Z_]+)`/g)].map((m) => m[1]!),
      );
      const covered = new Set(cases.filter((c) => c.row === row[0]).map((c) => c.guard));
      return [...tokens].filter((token) => !covered.has(token)).map((t) => `${row[0]!} ${t}`);
    });
    expect(missing).toEqual([]);
  });

  it('D-624 가드 실패가 있는 행은 TE-01·05·06·07·08·14·15·16·17·19·20이다(TE-11·12 불일치는 전이 없이 저장만)', () => {
    expect([...new Set(cases.map((c) => c.row))]).toEqual([
      'TE-01',
      'TE-05',
      'TE-06',
      'TE-07',
      'TE-08',
      'TE-14',
      'TE-15',
      'TE-16',
      'TE-17',
      'TE-19',
      'TE-20',
    ]);
  });

  it('TE-07 G-NOJOB이 G-GATE·G-ORDER·G-STATE-READY·G-BEATS 실패보다 먼저다(02 1.3-2)', () => {
    const result = run('beats_approved', ev.start_generation, {
      ...busy,
      ...closedGate,
      ...orderBroken,
      ...stateNotReady,
      ...tooFewBeats,
    })();
    expect(errorOf(result)?.code).toBe('JOB_ALREADY_RUNNING');
  });

  it('TE-17 G-NOJOB이 G-GATE·G-ORDER·G-NONEMPTY·G-REPORT 실패보다 먼저다(02 1.3-2)', () => {
    const result = run('in_review', ev.lock, {
      ...busy,
      ...closedGate,
      ...orderBroken,
      ...emptyVersion,
      latestReport: null,
    })();
    expect(errorOf(result)?.code).toBe('JOB_ALREADY_RUNNING');
  });
});

// 02 9.2 에러 코드 중 회차 전이(TE-xx·`회차:`·5.2 가드 열의 가드 ID)에 걸리는 코드가 모두 테스트 이름에 나오는지 본다.
describe('에러 코드 추적(02 9.2, 14 4.1, D-624)', () => {
  it('D-624 회차 전이 에러 코드가 모두 테스트 이름에 1회 이상 나온다', ({ task }) => {
    const transitionRows = parseMarkdownTable(
      readSpecSection('spec/02-state-machines.md', '### 5.2'),
    );
    const episodeGuards = new Set(
      transitionRows.flatMap((row) => [...row[3]!.matchAll(/`(G-[A-Z-]+)`/g)].map((m) => m[1]!)),
    );
    const codeRows = parseMarkdownTable(readSpecSection('spec/02-state-machines.md', '### 9.2'));
    const episodeCodes = codeRows
      .filter(([, , , where]) => {
        const cell = where!;
        return (
          /TE-\d{2}/.test(cell) ||
          cell.startsWith('회차:') ||
          [...cell.matchAll(/`(G-[A-Z-]+)`/g)].some((m) => episodeGuards.has(m[1]!))
        );
      })
      .map(([code]) => code!.replaceAll('`', ''));

    const names: string[] = [];
    const collect = (tasks: readonly { name: string; tasks?: readonly unknown[] }[]) => {
      for (const t of tasks) {
        names.push(t.name);
        if (t.tasks) collect(t.tasks as typeof tasks);
      }
    };
    collect(task.file.tasks);

    expect(episodeCodes).toEqual(
      expect.arrayContaining([
        'EPISODE_INVALID_TRANSITION',
        'JOB_ALREADY_RUNNING',
        'CONTENT_EMPTY',
        'BLOCKED_CONTENT_UNCHANGED',
        'COPYRIGHT_REPORT_MISSING',
        'COPYRIGHT_BLOCKED',
        'WARN_REASON_REQUIRED',
        'WRITING_GATE_CLOSED',
        'EPISODE_ORDER_VIOLATION',
        'STORY_STATE_NOT_READY',
        'BEATS_INVALID',
      ]),
    );
    expect(episodeCodes).not.toContain('DOCUMENT_INVALID_TRANSITION');
    // TE-14 되돌리기 코드(D-659)는 9.2 행 추가 전에도 테스트 이름에 있어야 한다.
    const required = [...new Set([...episodeCodes, 'EPISODE_VERSION_INCOMPATIBLE'])];
    expect(required.filter((code) => !names.some((name) => name.includes(code)))).toEqual([]);
  });
});
