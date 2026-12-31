import type { NextConfig } from 'next';

import { staticSecurityHeaders } from './src/server/http/security-headers';

const nextConfig: NextConfig = {
  // nonce CSP는 모든 페이지가 요청마다 렌더돼야 하고 PPR과 호환되지 않으므로
  // cacheComponents·partialPrefetching을 쓰지 않는다(12 5.2, D-631).
  // 네이티브 모듈은 번들하지 않고 런타임에 require한다(D-456).
  serverExternalPackages: ['@node-rs/argon2'],
  // 요청과 무관한 보안 헤더(12 5.2, NFR-406). 요청별 CSP는 src/proxy.ts가 붙인다(D-632).
  headers() {
    return Promise.resolve([
      {
        source: '/:path*',
        headers: staticSecurityHeaders({ production: process.env.NODE_ENV === 'production' }),
      },
    ]);
  },
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
