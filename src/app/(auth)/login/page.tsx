import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { LoginForm } from '@/components/auth/login-form';
import { safeNextPath } from '@/lib/auth/next-path';
import { getSessionUser, readSessionToken } from '@/server/domain/auth';

// 로그인 화면(11 5.0). 이미 로그인됐으면 서버에서 `next`(같은 출처만, 아니면 `/projects`)로 보낸다(D-638).
export const metadata: Metadata = {
  title: '로그인 · NoWrite',
};

type LoginPageProps = Readonly<{
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}>;

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const rawNext = (await searchParams).next;
  const next = typeof rawNext === 'string' ? rawNext : null;

  // 쿠키가 없거나 토큰 형식이 아니면 DB를 조회하지 않는다(D-312).
  const token = readSessionToken({ headers: await headers() });
  if (token !== null && (await getSessionUser(token)) !== null) {
    redirect(safeNextPath(next));
  }

  return (
    <main className="flex flex-1 items-center justify-center px-6 py-12">
      <section className="w-full max-w-sm rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
        <h1 className="mb-6 text-center text-xl font-semibold tracking-tight">NoWrite</h1>
        <LoginForm next={next} />
      </section>
    </main>
  );
}
