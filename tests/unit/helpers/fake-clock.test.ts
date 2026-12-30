import { describe, expect, it } from 'vitest';

import { FakeClock } from '../../helpers/fake-clock';

describe('FakeClock(14 2.4, D-387)', () => {
  it('NFR-301 sleep은 대기를 등록하고 advance가 만기된 대기만 해제한다', async () => {
    const clock = new FakeClock(0);
    const order: number[] = [];
    void clock.sleep(8000).then(() => order.push(8000));
    void clock.sleep(2000).then(() => order.push(2000));
    expect(clock.sleeps).toEqual([8000, 2000]);

    await clock.advance(1999);
    expect(order).toEqual([]);
    await clock.advance(1);
    expect(order).toEqual([2000]);
    expect(clock.now()).toBe(2000);
    await clock.advance(6000);
    expect(order).toEqual([2000, 8000]);
    expect(clock.pendingCount).toBe(0);
  });

  it('NFR-301 해제된 대기 뒤에 이어 등록된 대기도 같은 advance 안에서 만기면 해제한다(2·8초 연쇄)', async () => {
    const clock = new FakeClock(0);
    const run = async () => {
      await clock.sleep(2000);
      await clock.sleep(8000);
      return clock.now();
    };
    const result = run();
    await clock.advance(10_000);
    await expect(result).resolves.toBe(10_000);
    expect(clock.sleeps).toEqual([2000, 8000]);
  });

  it('NFR-301 runAll은 남은 대기를 모두 해제하고 시각을 마지막 만기로 맞춘다', async () => {
    const clock = new FakeClock(100);
    const run = async () => {
      for (const ms of [2000, 8000, 30_000]) await clock.sleep(ms);
    };
    const result = run();
    await clock.runAll();
    await result;
    expect(clock.now()).toBe(40_100);
    expect(clock.sleeps).toEqual([2000, 8000, 30_000]);
  });

  it('NFR-301 runAll은 단계 상한을 넘으면 실패한다', async () => {
    const clock = new FakeClock(0);
    let stop = false;
    const loop = async () => {
      while (!stop) await clock.sleep(1);
    };
    const looping = loop();
    await expect(clock.runAll(5)).rejects.toThrow('5단계');
    stop = true;
    await clock.advance(1);
    await looping;
  });

  it('JOB_CANCELED 대기 중 신호가 중단되면 signal.reason으로 reject하고 대기를 지운다', async () => {
    const clock = new FakeClock(0);
    const controller = new AbortController();
    const sleeping = clock.sleep(5000, controller.signal);
    controller.abort(new Error('canceled'));
    await expect(sleeping).rejects.toThrow('canceled');
    expect(clock.pendingCount).toBe(0);
  });

  it('JOB_CANCELED 이미 중단된 신호면 바로 reject하되 요청 기록은 남긴다', async () => {
    const clock = new FakeClock(0);
    await expect(clock.sleep(10, AbortSignal.abort(new Error('deadline')))).rejects.toThrow(
      'deadline',
    );
    expect(clock.sleeps).toEqual([10]);
    expect(clock.pendingCount).toBe(0);
  });
});
