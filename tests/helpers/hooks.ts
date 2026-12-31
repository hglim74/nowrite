// 작업 저장 직전 정지 훅(14 2.3 단계 실행, 2.4 `testHooks.beforeSave`). 정지를 건 jobId만 멈추고 나머지는 바로 통과한다.
import { installJobTestHooks } from '@/server/jobs/test-hooks';

export interface SaveGate {
  // 핸들러가 저장 직전에 도착하면 resolve한다.
  readonly reached: Promise<void>;
  // 멈춘 핸들러를 저장 단계로 보낸다. 도착 전에 불러도 된다(도착 즉시 통과).
  release(): void;
}

export interface TestHooks {
  pauseBeforeSave(jobId: string): SaveGate;
  dispose(): void;
}

interface GateState {
  arrive: () => void;
  released: Promise<void>;
}

export function installTestHooks(): TestHooks {
  const gates = new Map<string, GateState>();
  // 도착해 멈춘 작업도 dispose에서 풀 수 있도록 건 정지를 전부 기억한다.
  const issued: SaveGate[] = [];
  const uninstall = installJobTestHooks({
    async beforeSave(jobId) {
      const state = gates.get(jobId);
      if (state === undefined) return;
      // 같은 작업의 재시도가 다시 멈추지 않도록 한 번 쓰면 지운다.
      gates.delete(jobId);
      state.arrive();
      await state.released;
    },
  });
  return {
    pauseBeforeSave(jobId) {
      if (gates.has(jobId)) throw new Error(`[test-hooks] 이미 정지를 건 작업입니다: ${jobId}`);
      let arrive!: () => void;
      let release!: () => void;
      const reached = new Promise<void>((resolve) => {
        arrive = resolve;
      });
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      const gate: SaveGate = { reached, release };
      gates.set(jobId, { arrive, released });
      issued.push(gate);
      return gate;
    },
    dispose() {
      // 멈춘 핸들러가 남지 않도록 전부 풀고 지운다.
      for (const gate of issued) gate.release();
      issued.length = 0;
      gates.clear();
      uninstall();
    },
  };
}

let shared: TestHooks | undefined;

// runJobStep이 쓰는 fork 공용 훅. 처음 부를 때 설치하고, disposeSharedTestHooks가 풀어 준다.
export function sharedTestHooks(): TestHooks {
  shared ??= installTestHooks();
  return shared;
}

export function disposeSharedTestHooks(): void {
  shared?.dispose();
  shared = undefined;
}
