import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { QueryProvider } from '@/components/providers/query-provider';

import './globals.css';

// D-350: 외부 글꼴(next/font/google)을 쓰지 않고 globals.css의 한국어 시스템 글꼴 스택을 쓴다.
export const metadata: Metadata = {
  title: 'NoWrite',
  description: '웹소설 기획·집필 도구',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="ko" className="h-full">
      <body className="min-h-full flex flex-col bg-background text-foreground antialiased">
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
