import 'server-only';

// 운영 작업 핸들러 묶음(09 1장). 워커 진입점이 런타임에 넘긴다. 기본 의존성은 처음 실행할 때 만든다.
import type { EmbeddingProvider } from '@/server/adapters/embedding';

import type { JobHandler, JobHandlers } from '../registry';
import { createDefaultCopyrightCheckHandler } from './copyright-check';
import { createDefaultDocumentGenerationHandler } from './document-generation';
import { createDefaultEmbeddingIndexHandler } from './embedding-index';
import { createDefaultInputFilterHandler } from './input-filter';
import { createDefaultTextIndexHandler } from './text-index';

export { JOB_RECOVERIES } from './recoveries';

const lazy = (create: () => JobHandler): JobHandler => {
  let handler: JobHandler | undefined;
  return (ctx) => {
    handler ??= create();
    return handler(ctx);
  };
};

export interface JobHandlerResources {
  // 워커 시작 때 만들고 차원(384)을 검사한 임베딩 어댑터(09 12.3)
  embedding: EmbeddingProvider;
}

export const createJobHandlers = ({ embedding }: JobHandlerResources): JobHandlers => ({
  document_generation: lazy(createDefaultDocumentGenerationHandler),
  copyright_check: lazy(() => createDefaultCopyrightCheckHandler(embedding)),
  input_filter: lazy(createDefaultInputFilterHandler),
  text_index: lazy(createDefaultTextIndexHandler),
  embedding_index: lazy(() => createDefaultEmbeddingIndexHandler(embedding)),
});
