// 목록 "마지막 수정" 상대 시간(11 1장 시각 규칙, D-163). 24시간 이상이면 KST 절대 시간이다.
import { formatKstDateTime } from './version-labels';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const formatRelativeTime = (iso: string, nowMs: number): string => {
  // 시계가 어긋나 미래 시각이 와도 "방금 전"으로 둔다.
  const elapsed = Math.max(0, nowMs - new Date(iso).getTime());
  if (elapsed < MINUTE_MS) return '방금 전';
  if (elapsed < HOUR_MS) return `${String(Math.floor(elapsed / MINUTE_MS))}분 전`;
  if (elapsed < DAY_MS) return `${String(Math.floor(elapsed / HOUR_MS))}시간 전`;
  return formatKstDateTime(iso);
};
