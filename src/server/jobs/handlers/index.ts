import 'server-only';

// 운영 작업 핸들러 묶음(09 1장). 워커 진입점이 런타임에 넘긴다. 기본 의존성은 처음 실행할 때 만든다.
import type { JobHandler, JobHandlers } from '../registry';
import { createDefaultCopyrightCheckHandler } from './copyright-check';
import { createDefaultDocumentGenerationHandler } from './document-generation';

export { JOB_RECOVERIES } from './recoveries';

const lazy = (create: () => JobHandler): JobHandler => {
  let handler: JobHandler | undefined;
  return (ctx) => {
    handler ??= create();
    return handler(ctx);
  };
};

export const createJobHandlers = (): JobHandlers => ({
  document_generation: lazy(createDefaultDocumentGenerationHandler),
  copyright_check: lazy(createDefaultCopyrightCheckHandler),
});
