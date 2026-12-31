'use client';

// 2.3 연결 표시(11 2.3·9.1). 상태는 레이아웃의 ProjectEventsProvider가 공급한다.
import { type ProjectEventsStatus, useProjectEventsStatus } from '@/hooks/use-project-events';

const LABELS: Record<ProjectEventsStatus, string> = {
  connected: '● 실시간 연결',
  reconnecting: '◐ 다시 연결 중',
  offline: '○ 실시간 연결 끊김 · 10초마다 확인 중',
};

const TONES: Record<ProjectEventsStatus, string> = {
  connected: 'text-green-700',
  reconnecting: 'text-yellow-700',
  offline: 'text-muted-foreground',
};

export function ProjectConnectionStatus() {
  const status = useProjectEventsStatus();
  return (
    <span role="status" aria-live="polite" className={`text-sm ${TONES[status]}`}>
      {LABELS[status]}
    </span>
  );
}
