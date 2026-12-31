// 로그인 실패 제한 429 카운트다운(11 5.0). `details.retryAfterSec`를 마감 시각으로 바꿔 남은 초를 센다.

// 마감까지 남은 초(올림). 지났으면 0이다. 백그라운드 탭에서 타이머가 늦어져도 실제 시각 기준으로 맞는다.
export const remainingSeconds = (deadlineMs: number, nowMs: number): number =>
  Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000));

// 초를 `mm:ss`로 바꾼다. 60분 이상이면 분 자리가 늘어난다(예: `75:00`).
export const formatMmSs = (totalSec: number): string => {
  const sec = Math.max(0, Math.floor(totalSec));
  const minutes = Math.floor(sec / 60);
  const seconds = sec % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
};

// 429 응답의 `details.retryAfterSec`가 양의 정수일 때만 쓴다(서버 `Retry-After`와 같은 조건).
export const readRetryAfterSec = (details: Record<string, unknown> | undefined): number | null => {
  const value = details?.retryAfterSec;
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : null;
};

export const tooManyAttemptsMessage = (remainingSec: number): string =>
  `로그인 시도가 너무 많습니다. ${formatMmSs(remainingSec)} 후 다시 시도하세요`;
