import 'server-only';

// 앱 버전(12-nfr 7.1 `version`). package.json version + git 짧은 해시를 1회 계산한다(D-264).
import { execFileSync } from 'node:child_process';

import packageJson from '../../../package.json' with { type: 'json' };

function gitShortHash(): string | undefined {
  try {
    const hash = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    }).trim();
    return hash === '' ? undefined : hash;
  } catch {
    return undefined;
  }
}

export function formatVersion(version: string, hash: string | undefined): string {
  return hash === undefined ? version : `${version}+${hash}`;
}

export const APP_VERSION = formatVersion(packageJson.version, gitShortHash());
