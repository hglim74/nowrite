'use client';

// 로그아웃(11 5.1, A-02). 204 뒤 브라우저 임시본(`nowrite:draft:*`, `nowrite:wizard`)을 지우고 `/login`으로 간다
// (12-nfr 9.3, D-176). 401 세션 만료 때는 이 경로를 타지 않으므로 임시본이 남는다.
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api-client';

const DRAFT_PREFIX = 'nowrite:draft:';
const WIZARD_KEY = 'nowrite:wizard';

const clearBrowserDrafts = () => {
  const keys = Array.from({ length: window.localStorage.length }, (_, i) =>
    window.localStorage.key(i),
  );
  for (const key of keys) {
    if (key?.startsWith(DRAFT_PREFIX) === true) window.localStorage.removeItem(key);
  }
  window.sessionStorage.removeItem(WIZARD_KEY);
};

export function LogoutButton() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);

  const handleClick = async () => {
    setPending(true);
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // A-02는 세션이 없어도 204다. 실패는 네트워크 문제이므로 세션·임시본을 그대로 두고 다시 누르게 한다.
      setPending(false);
      return;
    }
    clearBrowserDrafts();
    queryClient.clear();
    router.replace('/login');
  };

  return (
    <Button variant="ghost" size="sm" onClick={() => void handleClick()} disabled={pending}>
      로그아웃
    </Button>
  );
}
