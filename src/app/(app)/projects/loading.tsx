// 프로젝트 목록 로딩: 카드 스켈레톤 6개(3열, 11 5.1)
export default function Loading() {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-6 py-8">
      <ul
        aria-busy="true"
        aria-label="불러오는 중"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
      >
        {Array.from({ length: 6 }, (_, k) => (
          <li
            key={k}
            className="h-36 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"
          />
        ))}
      </ul>
    </main>
  );
}
