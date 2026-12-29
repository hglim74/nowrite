// 테스트 프로세스의 외부 네트워크 연결을 막는다(14 1.1-1·9.3, D-301).
// net.connect·tls.connect·fetch(undici)는 모두 net.Socket.prototype.connect를 거치므로 이 한 곳만 감싼다.
import net from 'node:net';

export type NetworkGuardMode = 'deny-all' | 'localhost-only';

export type ConnectTarget =
  { kind: 'path'; path: string } | { kind: 'tcp'; host: string; port: string };

const LOCALHOST_NAMES = new Set(['localhost', '127.0.0.1', '::1']);
// URL은 기본 포트를 비워 두므로 메시지용으로 채운다.
const DEFAULT_PORTS: Record<string, string> = { 'http:': '80', 'https:': '443' };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const fromUrlString = (value: string): ConnectTarget | undefined => {
  if (!URL.canParse(value)) return undefined;
  const url = new URL(value);
  if (url.hostname === '') return undefined;
  return { kind: 'tcp', host: url.hostname, port: url.port || (DEFAULT_PORTS[url.protocol] ?? '') };
};

// connect 인자 형태를 하나로 맞춘다: `(port, host)`·`({ host, port })`·`({ path })`·`(path)`·URL 문자열,
// 그리고 net.connect가 넘기는 정규화 배열 `[[options, cb]]`.
export const normalizeTarget = (args: readonly unknown[]): ConnectTarget => {
  const first: unknown = Array.isArray(args[0]) ? (args[0] as unknown[])[0] : args[0];
  if (typeof first === 'number' || (typeof first === 'string' && /^\d+$/.test(first))) {
    const host = typeof args[1] === 'string' && args[1] !== '' ? args[1] : 'localhost';
    return { kind: 'tcp', host, port: String(first) };
  }
  if (typeof first === 'string') return fromUrlString(first) ?? { kind: 'path', path: first };
  if (isRecord(first)) {
    if (typeof first.path === 'string' && first.path !== '') {
      return { kind: 'path', path: first.path };
    }
    // Node 기본값처럼 host가 없으면 localhost로 본다.
    const host = typeof first.host === 'string' && first.host !== '' ? first.host : 'localhost';
    const port = typeof first.port === 'number' || typeof first.port === 'string' ? first.port : '';
    return { kind: 'tcp', host, port: String(port) };
  }
  return { kind: 'tcp', host: 'localhost', port: '' };
};

export const describeTarget = (target: ConnectTarget): string =>
  target.kind === 'path' ? target.path : `${target.host}:${target.port}`;

export const isAllowedTarget = (args: readonly unknown[], mode: NetworkGuardMode): boolean => {
  if (mode === 'deny-all') return false;
  const target = normalizeTarget(args);
  if (target.kind === 'path') return true;
  return LOCALHOST_NAMES.has(target.host.replace(/^\[(.*)\]$/, '$1').toLowerCase());
};

type Connect = typeof net.Socket.prototype.connect;

const connectDescriptor = (): PropertyDescriptor | undefined =>
  Object.getOwnPropertyDescriptor(net.Socket.prototype, 'connect');

let originalDescriptor: PropertyDescriptor | undefined;
let currentMode: NetworkGuardMode = 'deny-all';

// 이미 설치돼 있으면 모드만 바꾼다. 위반 연결은 동기 예외로 끝낸다.
export const installNetworkGuard = (mode: NetworkGuardMode): void => {
  currentMode = mode;
  if (originalDescriptor) return;
  const descriptor = connectDescriptor();
  if (!descriptor) {
    throw new Error('[network-guard] net.Socket.prototype.connect를 찾지 못했습니다');
  }
  originalDescriptor = descriptor;
  const original = descriptor.value as Connect;
  Object.defineProperty(net.Socket.prototype, 'connect', {
    ...descriptor,
    value: function guardedConnect(this: net.Socket, ...args: unknown[]): net.Socket {
      if (!isAllowedTarget(args, currentMode)) {
        throw new Error(`[network-guard] 차단된 연결: ${describeTarget(normalizeTarget(args))}`);
      }
      return Reflect.apply(original, this, args) as net.Socket;
    },
  });
};

export const uninstallNetworkGuard = (): void => {
  if (!originalDescriptor) return;
  Object.defineProperty(net.Socket.prototype, 'connect', originalDescriptor);
  originalDescriptor = undefined;
};

// 테스트에서 설치·복원 여부를 확인하는 용도다.
export const currentConnect = (): unknown => connectDescriptor()?.value;
