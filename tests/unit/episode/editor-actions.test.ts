// 회차 행위 가능 여부·다음 행동·목록 기본 페이지(08 3.4 E-01·E-02, 04 FR-201·FR-202, 11 7.2, 02 6.3, D-157).
import { describe, expect, it } from 'vitest';

import type { EpisodeStatus } from '@/db/schema/enums';
import {
  computeEpisodeActions,
  EPISODE_ACTIONS,
  type EpisodeActionsInput,
  type EpisodeNextAction,
  type EpisodeNextActionInput,
  episodeNextActionOf,
} from '@/server/domain/episode/editor-actions';
import { defaultPageOf, focusNumberOf } from '@/server/domain/episode/query';

import { makeBeats, makeEpisode, makeEpisodeContext } from './builders';

const CLOSED_GATE = {
  open: false,
  blockingDocuments: [{ type: 'characters' as const, status: 'draft' as const }],
};

const input = (
  overrides: {
    episode?: Parameters<typeof makeEpisode>[0];
    ctx?: Parameters<typeof makeEpisodeContext>[0];
    archived?: boolean;
    activeJob?: EpisodeActionsInput['activeJob'];
    storyStateRetry?: Partial<EpisodeActionsInput['storyStateRetry']>;
  } = {},
): EpisodeActionsInput => ({
  episode: makeEpisode(overrides.episode),
  ctx: makeEpisodeContext(overrides.ctx),
  archived: overrides.archived ?? false,
  activeJob: overrides.activeJob ?? null,
  storyStateRetry: {
    summaryExists: false,
    latestAsOfEpisode: 11,
    hasActiveStoryJob: false,
    ...overrides.storyStateRetry,
  },
});

describe('E-02 allowedActions·disabledReasons(FR-202, 02 6.3)', () => {
  it('FR-202 모든 행위는 allowedActions 또는 disabledReasons 중 정확히 한쪽에 있다', () => {
    const actions = computeEpisodeActions(input());
    const listed = [...actions.allowedActions, ...Object.keys(actions.disabledReasons)].sort();
    expect(listed).toEqual([...EPISODE_ACTIONS].sort());
  });

  it('AC-202-2 12화 in_review, 게이트 닫힘 → lock 비활성, code WRITING_GATE_CLOSED', () => {
    const actions = computeEpisodeActions(
      input({ episode: { status: 'in_review' }, ctx: { writingGate: CLOSED_GATE } }),
    );
    expect(actions.allowedActions).not.toContain('lock');
    expect(actions.disabledReasons.lock).toEqual({
      code: 'WRITING_GATE_CLOSED',
      message: '집필 게이트가 닫혀 있습니다',
    });
  });

  it('FR-202 in_review, 가드 통과 → lock·edit_body·reopen_beats 허용, cancel_job은 JOB_NOT_CANCELABLE', () => {
    const actions = computeEpisodeActions(input({ episode: { status: 'in_review' } }));
    expect(actions.allowedActions).toEqual(
      expect.arrayContaining(['lock', 'edit_body', 'reopen_beats']),
    );
    expect(actions.disabledReasons.cancel_job?.code).toBe('JOB_NOT_CANCELABLE');
  });

  it('PROJECT_ARCHIVED 보관 프로젝트 → 모든 행위 비활성, code PROJECT_ARCHIVED', () => {
    const actions = computeEpisodeActions(input({ archived: true }));
    expect(actions.allowedActions).toEqual([]);
    for (const action of EPISODE_ACTIONS) {
      expect(actions.disabledReasons[action]?.code).toBe('PROJECT_ARCHIVED');
    }
  });

  it('FR-203 EPISODE_ORDER_VIOLATION 이전 회차 미확정이면 비트 생성 문구에 회차 번호를 쓴다', () => {
    const actions = computeEpisodeActions(
      input({
        episode: { status: 'pending', currentBeatsVersionId: null, currentVersionId: null },
        ctx: { previousEpisode: { status: 'in_review' } },
      }),
    );
    expect(actions.disabledReasons.generate_beats).toEqual({
      code: 'EPISODE_ORDER_VIOLATION',
      message: '11화를 먼저 확정해야 12화를 진행할 수 있습니다.',
    });
  });

  it('FR-254 STORY_STATE_NOT_READY 요약 실패면 재실행 문구', () => {
    const actions = computeEpisodeActions(
      input({
        episode: { status: 'pending', currentBeatsVersionId: null, currentVersionId: null },
        ctx: {
          storyState: { previousSummaryExists: false, latestAsOfEpisode: 10, summaryFailed: true },
        },
      }),
    );
    expect(actions.disabledReasons.generate_beats).toEqual({
      code: 'STORY_STATE_NOT_READY',
      message: '11화 요약 생성에 실패했습니다. 12화를 시작하려면 다시 실행하세요',
    });
  });

  it('BEATS_INVALID 비트 승인 이유는 첫 위반 1개를 문장으로 쓴다', () => {
    const actions = computeEpisodeActions(input({ ctx: { currentBeats: makeBeats(2) } }));
    expect(actions.disabledReasons.approve_beats).toEqual({
      code: 'BEATS_INVALID',
      message: '비트는 3~6개여야 합니다(현재 2개)',
    });
  });

  it('J-03 JOB_NOT_CANCELABLE 회차 작업이 있으면 취소 허용, 취소 요청 뒤에는 비활성', () => {
    const job = { id: 'job_1', cancelRequested: false, cancelable: true };
    expect(computeEpisodeActions(input({ activeJob: job })).allowedActions).toContain('cancel_job');
    expect(
      computeEpisodeActions(input({ activeJob: { ...job, cancelRequested: true } })).disabledReasons
        .cancel_job,
    ).toEqual({ code: 'JOB_NOT_CANCELABLE', message: '취소를 요청했습니다' });
  });

  it('E-17 STORY_STATE_ALREADY_UPDATED locked 회차 요약·상태가 이미 갱신되면 재실행 비활성', () => {
    const locked = { status: 'locked' as const };
    expect(
      computeEpisodeActions(input({ episode: locked, storyStateRetry: { latestAsOfEpisode: 11 } }))
        .allowedActions,
    ).toContain('retry_story_state');
    expect(
      computeEpisodeActions(
        input({
          episode: locked,
          storyStateRetry: { summaryExists: true, latestAsOfEpisode: 12 },
        }),
      ).disabledReasons.retry_story_state?.code,
    ).toBe('STORY_STATE_ALREADY_UPDATED');
  });
});

// 04 FR-201 "다음 행동" 표의 행 순서 = 08 3.4 EpisodeNextAction 12값(D-157)
const nextInput = (overrides: Partial<EpisodeNextActionInput>): EpisodeNextActionInput => ({
  status: 'pending',
  number: 12,
  hasActiveJob: false,
  lockedCount: 11,
  writingGateOpen: true,
  storyStateReady: true,
  ...overrides,
});

const NEXT_ACTION_CASES: {
  name: string;
  input: EpisodeNextActionInput;
  expected: EpisodeNextAction;
}[] = [
  {
    name: '활성 작업 있음',
    input: nextInput({ status: 'generating', hasActiveJob: true }),
    expected: 'cancel',
  },
  { name: 'locked', input: nextInput({ status: 'locked', number: 3 }), expected: 'read' },
  {
    name: 'discarded',
    input: nextInput({ status: 'discarded', number: 41 }),
    expected: 'read_discarded',
  },
  { name: '진행 순서 아닌 pending', input: nextInput({ number: 13 }), expected: 'none' },
  {
    name: '게이트 닫힘',
    input: nextInput({ status: 'beats_approved', writingGateOpen: false }),
    expected: 'paused',
  },
  {
    name: 'G-STATE-READY 실패 pending',
    input: nextInput({ storyStateReady: false }),
    expected: 'wait_story_state',
  },
  { name: 'pending', input: nextInput({}), expected: 'generate_beats' },
  { name: 'beats_draft', input: nextInput({ status: 'beats_draft' }), expected: 'review_beats' },
  {
    name: 'beats_approved',
    input: nextInput({ status: 'beats_approved' }),
    expected: 'generate_body',
  },
  { name: 'in_review', input: nextInput({ status: 'in_review' }), expected: 'review' },
  { name: 'editing', input: nextInput({ status: 'editing' }), expected: 'fix_recheck' },
  { name: 'blocked', input: nextInput({ status: 'blocked' }), expected: 'resolve_block' },
];

describe('E-01 nextAction 12값(FR-201 다음 행동 표, D-157)', () => {
  it('FR-201 표의 12행이 서로 다른 12값에 대응한다', () => {
    expect(new Set(NEXT_ACTION_CASES.map((c) => c.expected)).size).toBe(12);
  });

  it.each(NEXT_ACTION_CASES)('FR-201 $name → $expected', ({ input: given, expected }) => {
    expect(episodeNextActionOf(given)).toBe(expected);
  });

  it('AC-201-1 12화 in_review → review, 13화 pending → none', () => {
    expect(episodeNextActionOf(nextInput({ status: 'in_review' }))).toBe('review');
    expect(episodeNextActionOf(nextInput({ number: 13 }))).toBe('none');
  });

  it('AC-201-3 게이트 닫힘, 12화 beats_approved → paused', () => {
    expect(
      episodeNextActionOf(nextInput({ status: 'beats_approved', writingGateOpen: false })),
    ).toBe('paused');
  });

  it('FR-201 활성 작업이 상태보다 먼저다(locked 회차의 요약 작업 → cancel)', () => {
    expect(episodeNextActionOf(nextInput({ status: 'locked', hasActiveJob: true }))).toBe('cancel');
  });
});

const rows = (statuses: EpisodeStatus[]) =>
  statuses.map((status, i) => ({ number: i + 1, status }));

describe('E-01 focusNumber·기본 페이지(08 1.6, D-111)', () => {
  it('FR-201 진행 중 회차가 있으면 그 번호', () => {
    expect(focusNumberOf(rows(['locked', 'in_review', 'pending']), 1)).toBe(2);
  });

  it('FR-201 진행 중 회차가 없으면 확정 회차 수 + 1화, 모두 확정이면 마지막 확정 회차', () => {
    expect(focusNumberOf(rows(['locked', 'pending', 'pending']), 1)).toBe(2);
    expect(focusNumberOf(rows(['locked', 'locked']), 2)).toBe(2);
  });

  it('FR-201 page 생략 시 focusNumber가 든 50행 페이지', () => {
    const numbers = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(defaultPageOf(numbers, 12)).toBe(1);
    expect(defaultPageOf(numbers, 51)).toBe(2);
    expect(defaultPageOf([], 1)).toBe(1);
  });
});
