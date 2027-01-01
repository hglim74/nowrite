import { WizardSkeleton } from '@/components/project/wizard/project-wizard';

// 생성 마법사 로딩: 장르 카드 스켈레톤 4개(11 5.2)
export default function Loading() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-6 py-8">
      <WizardSkeleton />
    </main>
  );
}
