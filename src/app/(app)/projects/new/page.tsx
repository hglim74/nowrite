import type { Metadata } from 'next';

import { ProjectWizard } from '@/components/project/wizard/project-wizard';
import { listGenrePublicMeta } from '@/server/llm/genre-templates/public-meta';

// 생성 마법사(11 5.2, 03 FR-101). 장르 카드 메타는 코드 상수를 서버에서 읽어 props로 넘긴다(D-92).
export const metadata: Metadata = {
  title: '새 프로젝트 · NoWrite',
};

export default function NewProjectPage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-6 py-8">
      <ProjectWizard genres={listGenrePublicMeta()} />
    </main>
  );
}
