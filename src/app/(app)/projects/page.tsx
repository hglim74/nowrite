import type { Metadata } from 'next';

// 프로젝트 목록 자리 화면(D-636). 목록·생성은 T-210에서 채운다.
export const metadata: Metadata = {
  title: '프로젝트 · NoWrite',
};

export default function ProjectsPage() {
  return (
    <main className="flex flex-1 flex-col gap-6 px-6 py-12">
      <h1 className="text-2xl font-semibold tracking-tight">프로젝트</h1>
    </main>
  );
}
