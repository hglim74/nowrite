import 'server-only';

// 구조화 로거(01 7.5, 12-nfr 7.1~7.3). JSON 한 줄로 기록하고 비밀값은 redact한다(D-264).
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

import pino, { type DestinationStream, type Logger } from 'pino';
import type PinoPretty from 'pino-pretty';

import { env } from '@/server/config/env';

import { APP_VERSION } from './version';

export type { Logger };

export const SERVICES = ['web', 'worker', 'script'] as const;
export type Service = (typeof SERVICES)[number];

// 12-nfr 7.2 카탈로그 + 인프라 연결 오류(D-265). 모든 로그 호출은 `{ event }`를 넣는다.
export const LOG_EVENTS = [
  'http.request',
  'job.started',
  'job.finished',
  'job.failed',
  'job.dispatch_failed',
  'llm.call',
  'llm.retry',
  'llm.cache_miss_unexpected',
  'llm.pricing_unknown_model',
  'llm.output_invalid',
  'llm.routing_table',
  'web_search.call',
  'web_search.retry',
  'embedding.retry',
  'copyright.corpus_pending',
  'gate.rejected',
  'auth.login_failed',
  'auth.login_locked',
  'reconciler.redispatch',
  'reconciler.timeout',
  'integrity.chain_verified',
  'integrity.chain_mismatch',
  'cost.job_exceeded',
  'budget.threshold',
  'worker.heartbeat_missing',
  'worker.started',
  'worker.stopping',
  'worker.stopped',
  'worker.shutdown_timeout',
  'worker.heartbeat_failed',
  'worker.error',
  'backup.succeeded',
  'backup.failed',
  'process.memory_high',
  'infra.redis_error',
  'infra.db_error',
  'infra.event_published',
] as const;
export type LogEvent = (typeof LOG_EVENTS)[number];

const SECRET_KEYS = [
  'password',
  'apiKey',
  'ANTHROPIC_API_KEY',
  'VOYAGE_API_KEY',
  'token',
  'webhookUrl',
];

// 01 7.5 경로 + pino `*.x`가 잡지 못하는 최상위 키(D-264).
export const REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  ...SECRET_KEYS.map((key) => `*.${key}`),
  ...SECRET_KEYS,
];
export const REDACT_CENSOR = '[REDACTED]';

export interface CreateLoggerOptions {
  service: Service;
  level?: string;
  destination?: DestinationStream;
}

// pino-pretty는 개발 의존성이라 개발 모드에서만 불러온다. transport 워커 스레드는 쓰지 않는다.
function prettyStream(): DestinationStream {
  const require = createRequire(import.meta.url);
  const pinoPretty = require('pino-pretty') as typeof PinoPretty;
  return pinoPretty.build({ sync: true });
}

function defaultDestination(): DestinationStream {
  return env.NODE_ENV === 'development' ? prettyStream() : pino.destination(1);
}

export function createLogger({
  service,
  level = env.LOG_LEVEL,
  destination,
}: CreateLoggerOptions): Logger {
  return pino(
    {
      level,
      base: { service, version: APP_VERSION },
      timestamp: pino.stdTimeFunctions.epochTime,
      messageKey: 'msg',
      redact: { paths: REDACT_PATHS, censor: REDACT_CENSOR },
    },
    destination ?? defaultDestination(),
  );
}

export const logger = createLogger({ service: process.env.NEXT_RUNTIME ? 'web' : 'worker' });

const graphemes = new Intl.Segmenter('ko', { granularity: 'grapheme' });

// 원고·사용자 입력 원문 대신 남기는 값(01 7.5, 12-nfr 7.3).
export function textFingerprint(text: string): { textLength: number; textSha256: string } {
  return {
    textLength: Array.from(graphemes.segment(text)).length,
    textSha256: createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 12),
  };
}
