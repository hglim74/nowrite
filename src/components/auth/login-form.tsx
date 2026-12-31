'use client';

// 로그인 폼(11 5.0). A-01로 로그인하고 성공하면 같은 출처 `next` 경로(아니면 `/projects`)로 이동한다.
import { Loader2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type SyntheticEvent, useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError, apiFetch, NetworkError } from '@/lib/api-client';
import { safeNextPath } from '@/lib/auth/next-path';
import {
  readRetryAfterSec,
  remainingSeconds,
  tooManyAttemptsMessage,
} from '@/lib/auth/retry-countdown';
import { LOGIN_ID_MAX_INPUT, PASSWORD_MAX_INPUT } from '@/server/domain/auth/schemas';

const LOGIN_PATH = '/api/auth/login';
const UNEXPECTED_MESSAGE = '요청을 처리하지 못했습니다. 다시 시도하세요.';

interface Lock {
  deadlineMs: number;
  remainingSec: number;
}

export function LoginForm({ next }: Readonly<{ next: string | null }>) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lock, setLock] = useState<Lock | null>(null);

  // 429 카운트다운. 1초마다 실제 시각으로 남은 초를 다시 계산하고 0이 되면 잠금을 푼다.
  const deadlineMs = lock?.deadlineMs ?? null;
  useEffect(() => {
    if (deadlineMs === null) return undefined;
    const id = window.setInterval(() => {
      const remainingSec = remainingSeconds(deadlineMs, Date.now());
      if (remainingSec === 0) {
        setLock(null);
        setErrorMessage(null);
      } else {
        setLock({ deadlineMs, remainingSec });
      }
    }, 1000);
    return () => {
      window.clearInterval(id);
    };
  }, [deadlineMs]);

  const handleError = (error: unknown) => {
    if (error instanceof ApiError) {
      const retryAfterSec = error.status === 429 ? readRetryAfterSec(error.details) : null;
      if (retryAfterSec !== null) {
        setLock({ deadlineMs: Date.now() + retryAfterSec * 1000, remainingSec: retryAfterSec });
        setErrorMessage(null);
        return;
      }
      setErrorMessage(error.message);
      return;
    }
    setErrorMessage(error instanceof NetworkError ? error.message : UNEXPECTED_MESSAGE);
  };

  const handleSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || lock !== null) return;
    const form = new FormData(event.currentTarget);
    setPending(true);
    setErrorMessage(null);
    try {
      await apiFetch(LOGIN_PATH, {
        method: 'POST',
        body: { loginId: form.get('loginId'), password: form.get('password') },
      });
      router.replace(safeNextPath(next));
    } catch (error) {
      handleError(error);
      setPending(false);
    }
  };

  const alertMessage = lock === null ? errorMessage : tooManyAttemptsMessage(lock.remainingSec);

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor="loginId">아이디</Label>
        <Input
          id="loginId"
          name="loginId"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          maxLength={LOGIN_ID_MAX_INPUT}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="password">비밀번호</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={PASSWORD_MAX_INPUT}
        />
      </div>
      <p role="alert" aria-live="assertive" className="min-h-5 text-sm text-destructive">
        {alertMessage}
      </p>
      <Button type="submit" disabled={pending || lock !== null}>
        {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
        로그인
      </Button>
    </form>
  );
}
