'use client';

// 01 7.6, D-352: 클라이언트당 QueryClient 1개를 만들어 하위 트리에 공급한다. Devtools는 넣지 않는다.
import { QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

import { makeQueryClient } from '@/lib/query/client';

export function QueryProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [client] = useState(makeQueryClient);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
