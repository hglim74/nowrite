import type { Metadata } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';

import { QueryProvider } from '@/components/providers/query-provider';

import './globals.css';

// D-350: 외부 글꼴(next/font/google)을 쓰지 않고 globals.css의 한국어 시스템 글꼴 스택을 쓴다.
export const metadata: Metadata = {
  title: 'NoWrite',
  description: '웹소설 기획·집필 도구',
};

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  // nonce CSP는 요청마다 렌더해야 붙으므로 모든 페이지를 동적 렌더로 강제한다(12 5.2, D-631).
  await connection();
  return (
    <html lang="ko" className="h-full">
      <body className="min-h-full flex flex-col bg-background text-foreground antialiased">
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
