// 단위 테스트에서 DB·Redis·네트워크 사용을 막는다(14 1.1-1·9.3, D-301). unit 프로젝트 setupFiles.
// 생성자를 부르는 순간 예외를 던지므로 import만 하는 모듈(지연 생성, D-302)은 그대로 쓸 수 있다.
// 외부 패키지 내부 require(bullmq → ioredis)에는 mock이 닿지 않지만 실제 연결은 네트워크 가드가 막는다.
import { vi } from 'vitest';

import { installNetworkGuard } from './network-guard';

vi.mock('pg', () => {
  // `new`로 부를 수 있도록 화살표가 아닌 function 구현을 쓴다.
  const forbidden = (name: string) =>
    vi.fn(function () {
      throw new Error(`[no-io] 단위 테스트에서 ${name} 사용 금지`);
    });
  const Pool = forbidden('pg.Pool');
  const Client = forbidden('pg.Client');
  return { Pool, Client, default: { Pool, Client } };
});

vi.mock('ioredis', () => {
  // `new`로 부를 수 있도록 화살표가 아닌 function 구현을 쓴다.
  const forbidden = (name: string) =>
    vi.fn(function () {
      throw new Error(`[no-io] 단위 테스트에서 ${name} 사용 금지`);
    });
  const Redis = forbidden('ioredis.Redis');
  const Cluster = forbidden('ioredis.Cluster');
  return { Redis, Cluster, default: Redis };
});

installNetworkGuard('deny-all');
