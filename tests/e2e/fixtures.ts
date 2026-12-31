// E2E 공용 fixture(14 7.1·9.3, D-301). 테스트 프로세스의 외부 연결을 막는다. 스펙 파일은 @playwright/test 대신 이 모듈을 import한다.
import { test as base } from '@playwright/test';

import { installNetworkGuard, uninstallNetworkGuard } from '../helpers/network-guard';

export const test = base.extend<object, { networkGuard: undefined }>({
  networkGuard: [
    async ({}, provide) => {
      installNetworkGuard('localhost-only');
      await provide(undefined);
      uninstallNetworkGuard();
    },
    { scope: 'worker', auto: true },
  ],
});

export { expect } from '@playwright/test';
export { E2E_OWNER_LOGIN_ID, E2E_OWNER_PASSWORD } from './e2e-env';
