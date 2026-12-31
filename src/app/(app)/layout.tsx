import type { ReactNode } from 'react';

import { requireOwner } from '@/server/domain/auth';

// 로그인 뒤 화면 그룹(11 2.1). 무세션이면 `/login?next=<원래 경로>`로 보낸다(NFR-401, D-638).
export default async function AppLayout({ children }: Readonly<{ children: ReactNode }>) {
  await requireOwner();
  return children;
}
