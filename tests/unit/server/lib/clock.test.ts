import { afterEach, describe, expect, it, vi } from 'vitest';

import { systemClock } from '@/server/lib/clock';

describe('systemClock(14 2.4)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('NFR-301 now는 Date.now 기준 epoch ms를 돌려준다', () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 30) });
    expect(systemClock.now()).toBe(Date.UTC(2026, 11, 30));
  });

  it('NFR-301 sleep(ms)는 ms가 지난 뒤 resolve한다', async () => {
    vi.useFakeTimers();
    let done = false;
    const sleeping = systemClock.sleep(2000).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(1999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await sleeping;
    expect(done).toBe(true);
  });

  it('JOB_CANCELED 대기 중 신호가 중단되면 signal.reason으로 reject하고 타이머를 지운다', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const reason = new Error('canceled');
    const sleeping = systemClock.sleep(8000, controller.signal);
    controller.abort(reason);
    await expect(sleeping).rejects.toBe(reason);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('JOB_CANCELED 이미 중단된 신호면 타이머 없이 바로 reject한다', async () => {
    vi.useFakeTimers();
    const signal = AbortSignal.abort(new Error('deadline'));
    await expect(systemClock.sleep(1000, signal)).rejects.toThrow('deadline');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('NFR-301 resolve 뒤에는 abort 리스너를 남기지 않는다', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const remove = vi.spyOn(controller.signal, 'removeEventListener');
    const sleeping = systemClock.sleep(10, controller.signal);
    await vi.advanceTimersByTimeAsync(10);
    await sleeping;
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
  });
});
