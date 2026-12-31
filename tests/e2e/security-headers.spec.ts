// 응답 보안 헤더(NFR-406, 12 5.2, D-637). proxy와 next.config `headers()`는 실서버에서만 돌므로 E2E로 확인한다.
import { buildCsp } from '../../src/server/http/security-headers';
import { expect, test } from './fixtures';

const NONCE_IN_CSP = /'nonce-([A-Za-z0-9+/=]+)'/;

const nonceOf = (csp: string | undefined): string => {
  const nonce = NONCE_IN_CSP.exec(csp ?? '')?.[1];
  if (nonce === undefined) throw new Error(`CSP에 nonce가 없습니다: ${String(csp)}`);
  return nonce;
};

test('NFR-406: /login 응답에 nonce CSP·nosniff·Referrer-Policy·Permissions-Policy·HSTS', async ({
  request,
}) => {
  const response = await request.get('/login');
  expect(response.status()).toBe(200);
  const headers = response.headers();

  const csp = headers['content-security-policy'];
  expect(csp).toBe(buildCsp({ nonce: nonceOf(csp), dev: false }));
  expect(csp).toContain("frame-ancestors 'none'");
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBe('same-origin');
  expect(headers['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
  // production 빌드(playwright.config.ts NODE_ENV=production)라 HSTS가 붙는다.
  expect(headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
});

test('NFR-406: 요청마다 nonce가 다르고 HTML의 모든 <script>가 응답 CSP와 같은 nonce를 가진다', async ({
  request,
}) => {
  const first = await request.get('/login');
  const second = await request.get('/login');
  const nonce = nonceOf(first.headers()['content-security-policy']);
  expect(nonceOf(second.headers()['content-security-policy'])).not.toBe(nonce);

  const scriptTags = (await first.text()).match(/<script\b[^>]*>/g) ?? [];
  expect(scriptTags.length).toBeGreaterThan(0);
  for (const tag of scriptTags) {
    expect(tag).toContain(`nonce="${nonce}"`);
  }
});

test('NFR-406: /login에서 CSP 위반 0건, 로그인 폼이 하이드레이션되어 동작한다', async ({
  page,
}) => {
  // 브라우저 콘솔의 CSP 위반 메시지와 `securitypolicyviolation` 이벤트를 함께 모은다.
  const consoleViolations: string[] = [];
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) consoleViolations.push(message.text());
  });
  await page.addInitScript(() => {
    const store = window as unknown as { __cspViolations: string[] };
    store.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      store.__cspViolations.push(
        `${event.violatedDirective} ${event.blockedURI} ${event.sourceFile} ${event.sample} ${event.disposition}`,
      );
    });
  });

  await page.goto('/login');
  await page.getByLabel('아이디').fill('nobody');
  await page.getByLabel('비밀번호').fill('not-a-real-password');
  await page.getByRole('button', { name: '로그인' }).click();

  // 클라이언트 JS가 돌아야 A-01을 호출하고 오류 줄을 채운다(하이드레이션 실패면 기본 폼 제출로 바뀐다).
  await expect(page.locator('form').getByRole('alert')).not.toBeEmpty();
  expect(new URL(page.url()).pathname).toBe('/login');
  expect(consoleViolations).toEqual([]);
  expect(
    await page.evaluate(() => (window as unknown as { __cspViolations: string[] }).__cspViolations),
  ).toEqual([]);
});

test('NFR-406: /api/health 응답에도 CSP·nosniff가 붙는다', async ({ request }) => {
  const response = await request.get('/api/health');
  const headers = response.headers();

  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['x-content-type-options']).toBe('nosniff');
});
