// diff 계산 Web Worker(11 8.3, D-155). 2,000ms 계산 동안 화면이 멈추지 않도록 `computeDiff`를 여기서 돌린다.
// 메시지: `{ id, input: { kind, left, right, ignoreWhitespace } }` → `{ id, result }`. id로 늦게 온 응답을 버린다.
import { computeDiff, type DiffInput, type DiffResult } from './diff';

export interface DiffWorkerRequest {
  id: number;
  input: DiffInput;
}

export interface DiffWorkerResponse {
  id: number;
  result: DiffResult;
  // 계산 시간(ms). E2E 성능 측정(NFR-111)과 화면 로그용
  elapsedMs: number;
}

export const handleDiffRequest = (request: DiffWorkerRequest): DiffWorkerResponse => {
  const started = performance.now();
  const result = computeDiff(request.input);
  return { id: request.id, result, elapsedMs: performance.now() - started };
};

interface WorkerScope {
  onmessage: ((event: MessageEvent<DiffWorkerRequest>) => void) | null;
  postMessage: (message: DiffWorkerResponse) => void;
}

// 워커 전역에서만 수신기를 단다(단위 테스트에서 import해도 부작용 없음).
const scope = globalThis as unknown as Partial<WorkerScope> & { document?: unknown };
const post = scope.postMessage;
if (typeof post === 'function' && scope.document === undefined && 'onmessage' in scope) {
  scope.onmessage = (event) => {
    post.call(scope, handleDiffRequest(event.data));
  };
}
