import 'server-only';

// 작업 핸들러 테스트 훅(14 2.3·2.4, D-697). 핸들러는 결과 저장 트랜잭션 직전에 `testHooks.beforeSave(jobId)`를 부른다.
// 운영 빌드(`NODE_ENV=production`)와 훅을 설치하지 않은 프로세스에서는 아무것도 하지 않는다.
// 테스트는 tests/helpers/hooks.ts로 구현을 설치해 두 작업의 저장 순서를 정한다(C1~C12, 09 5.4).

export interface JobTestHooks {
  beforeSave(jobId: string): Promise<void>;
}

const globalForHooks = globalThis as typeof globalThis & { __nowriteJobTestHooks?: JobTestHooks };

export function installJobTestHooks(hooks: JobTestHooks): () => void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('[test-hooks] 운영 환경에서는 테스트 훅을 설치할 수 없습니다');
  }
  globalForHooks.__nowriteJobTestHooks = hooks;
  return () => {
    if (globalForHooks.__nowriteJobTestHooks === hooks) delete globalForHooks.__nowriteJobTestHooks;
  };
}

export const testHooks: JobTestHooks = {
  async beforeSave(jobId) {
    if (process.env.NODE_ENV === 'production') return;
    await globalForHooks.__nowriteJobTestHooks?.beforeSave(jobId);
  },
};
