import { Button } from '@/components/ui/button';

// UI 기반 확인 화면(T-009, D-354). T-210에서 `/projects` 리다이렉트로 바꾸고 Button 스모크를 옮긴다.
export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 px-6 py-24 text-center">
      <h1 className="text-3xl font-semibold tracking-tight">NoWrite</h1>
      <p className="max-w-md text-muted-foreground">
        AI와 함께 웹소설을 기획하고 회차를 집필하는 개인용 도구입니다.
      </p>
      <Button type="button">시작하기</Button>
    </main>
  );
}
