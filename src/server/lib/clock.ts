import 'server-only';

// 시계 포트(14 2.4, D-180·D-387). 재시도 대기·스트림 무응답·작업 마감처럼 시간에 기대는 판정은
// Date.now()·setTimeout을 직접 쓰지 않고 이 포트를 주입받는다. 테스트는 tests/helpers/fake-clock.ts를 쓴다.

export interface Clock {
  // 앱 기준 현재 시각(epoch ms)
  now(): number;
  // ms 뒤에 resolve한다. signal이 중단되면 signal.reason으로 reject한다.
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

// 중단된 신호의 사유. reason이 비어 있으면 DOMException('AbortError')을 쓴다.
// abort(reason)에 Error가 아닌 값을 넘겨도 그 값을 그대로 전달하려고 타입만 Error로 맞춘다.
export const abortReason = (signal: AbortSignal): Error =>
  (signal.reason ?? new DOMException('This operation was aborted', 'AbortError')) as Error;

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(abortReason(signal));
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        if (signal) reject(abortReason(signal));
      };
      const timer = setTimeout(
        () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        },
        Math.max(0, ms),
      );
      signal?.addEventListener('abort', onAbort, { once: true });
    }),
};
