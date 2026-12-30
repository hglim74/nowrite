// 가짜 시계(14 2.4, D-387). sleep은 대기만 등록하고, advance(ms)가 만기된 대기를 시각 순서대로 해제한다.
// 실제 setTimeout을 쓰지 않으므로 재시도 대기 2·8·30초를 즉시 재현한다(14 10장).
import { abortReason, type Clock } from '@/server/lib/clock';

interface PendingSleep {
  dueAt: number;
  seq: number;
  resolve: () => void;
}

// 대기 해제 뒤 이어지는 async 연쇄(다음 sleep 등록 등)가 돌 수 있도록 매크로태스크 한 번을 양보한다.
const flushMicrotasks = () => new Promise<void>((resolve) => setImmediate(resolve));

export class FakeClock implements Clock {
  // 요청된 대기 시간(ms)을 호출 순서대로 기록한다. 테스트는 [2000, 8000] 같은 값을 대조한다.
  readonly sleeps: number[] = [];
  private current: number;
  private seq = 0;
  private pending: PendingSleep[] = [];

  constructor(startAt = Date.UTC(2026, 0, 1)) {
    this.current = startAt;
  }

  now(): number {
    return this.current;
  }

  sleep(ms: number, signal?: AbortSignal): Promise<void> {
    this.sleeps.push(ms);
    return new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(abortReason(signal));
        return;
      }
      const entry: PendingSleep = {
        dueAt: this.current + Math.max(0, ms),
        seq: this.seq++,
        resolve: () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        },
      };
      const onAbort = () => {
        this.pending = this.pending.filter((p) => p !== entry);
        if (signal) reject(abortReason(signal));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.push(entry);
    });
  }

  // 해제되지 않은 대기 수
  get pendingCount(): number {
    return this.pending.length;
  }

  // 시각을 ms만큼 진행한다. 도중에 새로 등록된 대기도 만기면 함께 해제한다.
  async advance(ms: number): Promise<void> {
    const target = this.current + ms;
    await flushMicrotasks();
    for (;;) {
      const next = this.pending
        .filter((p) => p.dueAt <= target)
        .sort((a, b) => a.dueAt - b.dueAt || a.seq - b.seq)[0];
      if (!next) break;
      this.pending = this.pending.filter((p) => p !== next);
      this.current = Math.max(this.current, next.dueAt);
      next.resolve();
      await flushMicrotasks();
    }
    this.current = target;
  }

  // 남은 대기가 없을 때까지 가장 이른 만기로 진행한다. 상한을 넘으면 무한 재시도로 보고 실패한다.
  async runAll(maxSteps = 100): Promise<void> {
    await flushMicrotasks();
    for (let step = 0; this.pending.length > 0; step++) {
      if (step >= maxSteps)
        throw new Error(`FakeClock.runAll: ${String(maxSteps)}단계를 넘었습니다`);
      const dueAt = Math.min(...this.pending.map((p) => p.dueAt));
      await this.advance(Math.max(0, dueAt - this.current));
    }
  }
}
