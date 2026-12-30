// 메모리 스트림 로거(12-nfr 7.4 로그 검증용). createLogger({ destination })로 만든 pino 로거의 JSON 줄을 모은다.
import { Writable } from 'node:stream';

import { createLogger, type Logger } from '@/server/infra/logger';

export interface MemoryLogger {
  logger: Logger;
  // 지금까지 남은 로그 줄. event를 주면 그 이벤트만 거른다
  lines: (event?: string) => Record<string, unknown>[];
  // 원문 미포함 검사용 전체 출력
  raw: () => string;
}

export function createMemoryLogger(): MemoryLogger {
  let output = '';
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      output += chunk.toString('utf8');
      callback();
    },
  });
  const logger = createLogger({ service: 'worker', level: 'info', destination: stream });
  return {
    logger,
    lines: (event) =>
      output
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((line) => event === undefined || line.event === event),
    raw: () => output,
  };
}
