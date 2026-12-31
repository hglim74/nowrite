// 블록 A 고정 규칙 포함 확인(06 FR-413, 13 GWT-413-1, D-591). 실제 API 대신 FakeLlmClient 호출 기록을 본다.
import { describe, expect, it } from 'vitest';

import { buildSystemA } from '@/server/llm/caching';
import { GENERATION_TASKS } from '@/server/llm/client';
import { GENRE_TEMPLATE_DEFS } from '@/server/llm/genre-templates';
import { COPYRIGHT_RULES_KO } from '@/server/llm/prompts/shared/copyright-rules.ko';
import { WRITER_ROLE_KO } from '@/server/llm/prompts/shared/writer-role.ko';

import { createFakeLlmStack, llmRequest } from '../../helpers/fake-llm';

describe('블록 A(생성) 고정 규칙(06 FR-413)', () => {
  it('GWT-413-1 / AC-413-1: 생성 작업 5종 요청의 system[0].text가 모두 copyright-rules.ko.ts 상수를 포함한다', async () => {
    const stack = createFakeLlmStack();
    for (const task of GENERATION_TASKS) {
      stack.fake.script(task, [{ text: '생성 결과' }]);
      await stack.client.generate(
        llmRequest({
          task,
          system: [buildSystemA('generation')],
          meta: {
            jobId: `job-${task}`,
            attempt: 1,
            purpose: 'initial',
            promptVersion: 't202-test',
          },
        }),
      );
    }

    expect(stack.fake.calls.map((call) => call.task)).toEqual([...GENERATION_TASKS]);
    for (const call of stack.fake.calls) {
      const text = call.system[0]?.text ?? '';
      expect(text).toContain(COPYRIGHT_RULES_KO);
      // 고정 규칙이 블록 맨 앞이고 작가 역할이 뒤따른다(10 2.1)
      expect(text.startsWith(COPYRIGHT_RULES_KO)).toBe(true);
      expect(text).toContain(WRITER_ROLE_KO);
    }
  });

  it('NFR-205: 생성 블록 A는 장르와 무관하게 5종 작업이 같은 바이트를 공유한다(09 9.1)', async () => {
    const stack = createFakeLlmStack();
    for (const [index, task] of GENERATION_TASKS.entries()) {
      // 장르 템플릿을 넘겨도 generation은 무시한다
      const genre = Object.values(GENRE_TEMPLATE_DEFS)[index % 4];
      stack.fake.script(task, [{ text: '생성 결과' }]);
      await stack.client.generate(
        llmRequest({
          task,
          system: [buildSystemA('generation', genre)],
          meta: {
            jobId: `job-${task}`,
            attempt: 1,
            purpose: 'initial',
            promptVersion: 't202-test',
          },
        }),
      );
    }

    const blocks = stack.fake.calls.map((call) => call.system[0]);
    expect(new Set(blocks.map((block) => JSON.stringify(block))).size).toBe(1);
    expect(blocks[0]?.cache).toBe('1h');
  });
});
