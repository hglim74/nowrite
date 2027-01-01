// J5 검사 항목 실행 순서·실패 중단·원인 분류(06 FR-402, 09 1.6 checking, D-86, T-207).
import { describe, expect, it } from 'vitest';

import { CheckIncompleteError } from '@/server/domain/copyright/errors';
import { createCopyrightItemRegistry } from '@/server/domain/copyright/registry';
import { failureCauseOf, runCopyrightItems } from '@/server/domain/copyright/run-check';
import type {
  CopyrightCheckItem,
  CopyrightTarget,
  ItemRunOutput,
} from '@/server/domain/copyright/types';
import { NonRetryableExternalError, RetryableExternalError } from '@/server/errors';

import { fakeCopyrightItems } from '../../../../helpers/fake-copyright';

const T0 = new Date('2027-01-01T00:00:00.000Z');

const target = (overrides: Partial<CopyrightTarget> = {}): CopyrightTarget => ({
  ownerId: '00000000-0000-7000-8000-000000000001',
  projectId: '00000000-0000-7000-8000-000000000002',
  targetType: 'document',
  targetId: '00000000-0000-7000-8000-000000000003',
  versionId: '00000000-0000-7000-8000-000000000004',
  versionNo: 1,
  subjectKind: 'worldbuilding',
  episodeNumber: null,
  text: '본문',
  contentHash: 'a'.repeat(64),
  authorship: { createdBy: 'ai', source: 'ai_generate', revertedFrom: null },
  versionSource: 'ai_generate',
  inputFilterResult: null,
  properNounSeeds: null,
  genreTemplate: 'fantasy',
  genreTemplateVersion: 'fantasy@1',
  excludeSourceVersionIds: [],
  settingsSnapshot: {
    textWarnChars: 20,
    textBlockChars: 50,
    properNounMaxSearch: 30,
    searchCacheDays: 30,
    selfSimilarityMin: 0.85,
    llmChunkChars: 40_000,
  },
  ...overrides,
});

const options = (items: CopyrightCheckItem[], signal = new AbortController().signal) => ({
  registry: createCopyrightItemRegistry(items),
  signal,
  now: () => T0,
});

const output: ItemRunOutput = { findings: [], summary: 'ok', model: null };

describe('failureCauseOf(FR-402 jobs.error.cause)', () => {
  it('CHECK_INCOMPLETE: 외부 오류 reason이 원인 분류 값이면 그대로, stream_stalled는 timeout, 나머지 외부 오류는 llm_failed, 일반 예외는 null', () => {
    expect(failureCauseOf(new RetryableExternalError('search_failed'))).toBe('search_failed');
    expect(failureCauseOf(new NonRetryableExternalError('llm_output_invalid'))).toBe(
      'llm_output_invalid',
    );
    expect(failureCauseOf(new RetryableExternalError('timeout'))).toBe('timeout');
    expect(failureCauseOf(new RetryableExternalError('stream_stalled'))).toBe('timeout');
    expect(failureCauseOf(new RetryableExternalError('server_error'))).toBe('llm_failed');
    expect(failureCauseOf(new TypeError('bug'))).toBeNull();
  });
});

describe('runCopyrightItems(FR-401·402)', () => {
  it('AC-401-1: ⑥ 문체 가이드는 plot_similarity를 실행하지 않고 applicable false로 남긴다. 결과는 6종', async () => {
    const items = fakeCopyrightItems();
    const outcomes = await runCopyrightItems(
      target({ subjectKind: 'style_guide' }),
      options(items),
    );
    expect(outcomes).toHaveLength(6);
    expect(outcomes.filter((o) => !o.applicable).map((o) => o.itemCode)).toEqual([
      'plot_similarity',
    ]);
    expect(items.find((i) => i.itemCode === 'plot_similarity')?.calls).toHaveLength(0);
  });

  it('FR-402: input_filter → text_similarity를 끝낸 뒤 LLM 묶음을 시작하고, 진행 보고 done/total은 적용 항목 기준', async () => {
    const order: string[] = [];
    const items: CopyrightCheckItem[] = fakeCopyrightItems().map((item) => ({
      itemCode: item.itemCode,
      run: async () => {
        order.push(`start:${item.itemCode}`);
        await Promise.resolve();
        order.push(`end:${item.itemCode}`);
        return output;
      },
    }));
    const progress: { item: string; done: number; total: number }[] = [];
    await runCopyrightItems(target(), {
      ...options(items),
      onItemStart: (p) => {
        progress.push({ item: p.item, done: p.done, total: p.total });
        return Promise.resolve();
      },
    });
    expect(order.slice(0, 4)).toEqual([
      'start:input_filter',
      'end:input_filter',
      'start:text_similarity',
      'end:text_similarity',
    ]);
    expect(progress[0]).toEqual({ item: 'input_filter', done: 0, total: 6 });
    expect(progress[1]).toEqual({ item: 'text_similarity', done: 1, total: 6 });
    expect(progress).toHaveLength(6);
  });

  it('GWT-402-1 CHECK_INCOMPLETE: 한 묶음 실패 → 다른 묶음 신호를 끊고 CheckIncompleteError(item·cause)', async () => {
    let otherSignal: AbortSignal | undefined;
    const items: CopyrightCheckItem[] = fakeCopyrightItems().map((item) => {
      if (item.itemCode === 'proper_noun') {
        return {
          itemCode: item.itemCode,
          run: () => Promise.reject(new RetryableExternalError('search_failed')),
        };
      }
      if (item.itemCode === 'plot_similarity') {
        return {
          itemCode: item.itemCode,
          run: (_t, ctx) => {
            otherSignal = ctx.signal;
            return new Promise<ItemRunOutput>((_resolve, reject) => {
              ctx.signal?.addEventListener('abort', () => {
                reject(new RetryableExternalError('canceled'));
              });
            });
          },
        };
      }
      return item;
    });
    const error = await runCopyrightItems(target(), options(items)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CheckIncompleteError);
    expect(error).toMatchObject({ item: 'proper_noun', failureCause: 'search_failed' });
    expect(otherSignal?.aborted).toBe(true);
  });

  it('JOB_CANCELED: 작업 신호가 끊기면 CheckIncompleteError로 바꾸지 않고 원래 오류를 올린다', async () => {
    const controller = new AbortController();
    const items: CopyrightCheckItem[] = fakeCopyrightItems().map((item) =>
      item.itemCode === 'input_filter'
        ? {
            itemCode: item.itemCode,
            run: () => {
              controller.abort('canceled');
              return Promise.reject(new RetryableExternalError('canceled'));
            },
          }
        : item,
    );
    const error = await runCopyrightItems(target(), options(items, controller.signal)).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(RetryableExternalError);
  });
});
