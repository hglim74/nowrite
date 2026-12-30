import { describe, expect, it } from 'vitest';

import { envSchema } from '@/server/config/env';
import { GENERATION_TASKS, LLM_TASKS, type LlmTask } from '@/server/llm/client';
import {
  MODEL_ROUTES,
  modelFamily,
  parseEffortOverrides,
  resolveRoute,
  routingTable,
  type RoutingEnv,
} from '@/server/llm/models';

import { extractCodes, parseMarkdownTable, readSpecSection } from '../../../helpers/spec-table';

const SPEC = 'spec/design/09-jobs-llm-pipeline.md';

// env.ts 기본값(01 9장)을 그대로 쓴다.
const defaultModel = (key: 'LLM_MODEL_GENERATION' | 'LLM_MODEL_REVIEW' | 'LLM_MODEL_LIGHT') =>
  envSchema.shape[key].parse(undefined);

const baseEnv = (overrides: Partial<RoutingEnv> = {}): RoutingEnv => ({
  LLM_MODEL_GENERATION: defaultModel('LLM_MODEL_GENERATION'),
  LLM_MODEL_REVIEW: defaultModel('LLM_MODEL_REVIEW'),
  LLM_MODEL_LIGHT: defaultModel('LLM_MODEL_LIGHT'),
  LLM_EFFORT_OVERRIDES: {},
  LLM_GENERATION_CACHE_TTL: '1h',
  ...overrides,
});

const NON_GENERATION_TASKS = LLM_TASKS.filter(
  (task) => !(GENERATION_TASKS as readonly LlmTask[]).includes(task),
);

describe('models.ts 모델 라우팅(09 8.1~8.2, D-16)', () => {
  it('NFR-204: 심사·경량 LlmTask 5종은 Opus 모델로 라우팅되지 않는다', () => {
    expect(NON_GENERATION_TASKS).toEqual([
      'copyright_review',
      'consistency_check',
      'input_filter',
      'episode_summary',
      'state_extraction',
    ]);
    for (const task of NON_GENERATION_TASKS) {
      const route = resolveRoute(task, baseEnv());
      expect(route.modelFamily, task).not.toBe('opus');
      expect(route.model, task).not.toMatch(/opus/i);
      expect(MODEL_ROUTES[task].modelEnv, task).not.toBe('LLM_MODEL_GENERATION');
    }
  });

  it('NFR-204: 생성 task 5종만 LLM_MODEL_GENERATION(Opus)을 쓴다', () => {
    for (const task of GENERATION_TASKS) {
      const route = resolveRoute(task, baseEnv());
      expect(MODEL_ROUTES[task].modelEnv, task).toBe('LLM_MODEL_GENERATION');
      expect(route.modelFamily, task).toBe('opus');
    }
  });

  it('NFR-204: D-16 09 8.1 라우팅 표 10행의 모델 환경 변수·기본 모델과 같다', () => {
    const rows = parseMarkdownTable(readSpecSection(SPEC, '### 8.1'));
    expect(rows).toHaveLength(LLM_TASKS.length);
    const specRows = rows.map((cells) => {
      const [task, modelEnv, model] = cells.slice(0, 3).map((cell) => extractCodes(cell)[0]);
      return { task, modelEnv, model };
    });
    expect(specRows.map((row) => row.task)).toEqual([...LLM_TASKS]);
    for (const { task, modelEnv, model } of specRows) {
      const route = MODEL_ROUTES[task as LlmTask];
      expect(route.modelEnv, task).toBe(modelEnv);
      expect(resolveRoute(task as LlmTask, baseEnv()).model, task).toBe(model);
    }
  });

  it('NFR-204: D-16 09 8.2 상수 표 10행(modelEnv·effort·maxTokens·cacheTtl)과 1:1이다', () => {
    const rows = parseMarkdownTable(readSpecSection(SPEC, '### 8.2'));
    const specRoutes = Object.fromEntries(
      rows.map((cells): [string, unknown] => {
        const [taskCell = '', envCell = '', effortCell = '', maxCell = '', ttlCell = ''] = cells;
        return [
          extractCodes(taskCell)[0] ?? '',
          {
            modelEnv: extractCodes(envCell)[0],
            effort: extractCodes(effortCell)[0],
            maxTokens: Number(maxCell.replaceAll(',', '')),
            cacheTtl: extractCodes(ttlCell)[0],
          },
        ];
      }),
    );
    expect(specRoutes).toEqual(MODEL_ROUTES);
    expect(Object.keys(MODEL_ROUTES)).toEqual([...LLM_TASKS]);
  });

  it('NFR-204 resolveRoute는 기본 effort·maxTokens·cacheTtl·모델 계열을 돌려준다', () => {
    expect(resolveRoute('episode_generation', baseEnv())).toEqual({
      model: 'claude-opus-5-5',
      effort: 'high',
      maxTokens: 64_000,
      cacheTtl: '1h',
      modelFamily: 'opus',
    });
    expect(resolveRoute('copyright_review', baseEnv())).toEqual({
      model: 'claude-sonnet-5-5',
      effort: 'medium',
      maxTokens: 8_000,
      cacheTtl: '5m',
      modelFamily: 'sonnet',
    });
    expect(resolveRoute('input_filter', baseEnv()).modelFamily).toBe('haiku');
  });

  it('NFR-204 LLM_MODEL_* 환경 변수로 모델을 바꾸면 그 ID를 쓴다', () => {
    const env = baseEnv({ LLM_MODEL_REVIEW: 'claude-sonnet-5-6', LLM_MODEL_LIGHT: 'custom-model' });
    expect(resolveRoute('consistency_check', env).model).toBe('claude-sonnet-5-6');
    expect(resolveRoute('state_extraction', env)).toMatchObject({
      model: 'custom-model',
      modelFamily: 'unknown',
    });
  });

  it('NFR-204 LLM_EFFORT_OVERRIDES는 해당 task의 effort만 바꾼다', () => {
    const env = baseEnv({ LLM_EFFORT_OVERRIDES: { episode_generation: 'xhigh' } });
    expect(resolveRoute('episode_generation', env).effort).toBe('xhigh');
    expect(resolveRoute('document_generation', env).effort).toBe('high');
  });

  it('NFR-204 LLM_EFFORT_OVERRIDES에 모르는 키가 있으면 시작 시 오류다', () => {
    expect(() =>
      parseEffortOverrides({ episode_generation: 'max', episode_gen: 'low', Input_Filter: 'low' }),
    ).toThrow(/episode_gen, Input_Filter/);
    expect(parseEffortOverrides({ input_filter: 'medium' })).toEqual({ input_filter: 'medium' });
    expect(parseEffortOverrides({})).toEqual({});
  });

  it('NFR-205 LLM_GENERATION_CACHE_TTL=5m이면 생성 task만 5m이 되고 심사·경량은 그대로다', () => {
    const env = baseEnv({ LLM_GENERATION_CACHE_TTL: '5m' });
    for (const task of GENERATION_TASKS) expect(resolveRoute(task, env).cacheTtl, task).toBe('5m');
    for (const task of NON_GENERATION_TASKS) {
      expect(resolveRoute(task, env).cacheTtl, task).toBe('5m');
    }
    expect(resolveRoute('episode_generation', baseEnv()).cacheTtl).toBe('1h');
  });

  it('NFR-204 routingTable은 09 8.1 순서로 task → model, effort를 돌려준다', () => {
    const table = routingTable(baseEnv({ LLM_EFFORT_OVERRIDES: { input_filter: 'medium' } }));
    expect(table.map((row) => row.task)).toEqual([...LLM_TASKS]);
    expect(table[0]).toEqual({
      task: 'document_generation',
      model: 'claude-opus-5-5',
      effort: 'high',
    });
    expect(table.find((row) => row.task === 'input_filter')).toEqual({
      task: 'input_filter',
      model: 'claude-haiku-5-5',
      effort: 'medium',
    });
  });

  it('NFR-204 modelFamily는 모델 ID에서 계열을 고른다', () => {
    expect(modelFamily('claude-opus-5-5')).toBe('opus');
    expect(modelFamily('claude-sonnet-5-6')).toBe('sonnet');
    expect(modelFamily('claude-haiku-5-5')).toBe('haiku');
    expect(modelFamily('other')).toBe('unknown');
  });
});
