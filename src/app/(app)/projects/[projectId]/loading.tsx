// S2 로딩(11 5.3 화면 상태): 요약 줄 + 카드 6개 스켈레톤(같은 그리드)
export default function ProjectBoardLoading() {
  return (
    <main
      aria-busy="true"
      aria-label="불러오는 중"
      className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-6 py-6"
    >
      <div className="h-7 w-2/3 animate-pulse rounded bg-muted motion-reduce:animate-none" />
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 lg:gap-10">
        {Array.from({ length: 6 }, (_, k) => (
          <div
            key={k}
            className="h-48 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"
          />
        ))}
      </div>
    </main>
  );
}
