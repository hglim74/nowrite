// Next 서버 시작 훅(Next instrumentation 규약). register()가 끝나야 요청을 받는다.
export async function register(): Promise<void> {
  // EC-DOC-04: 의존 그래프에 순환이 있으면 서버를 시작하지 않는다(D-616). Edge 번들에는 넣지 않는다.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { assertDocumentGraph } = await import('@/server/domain/document');
    assertDocumentGraph();
    // J-03 queued 취소의 02 8장 복구 전이(09 5.5). 순환 의존을 피해 여기서 등록한다(D-722).
    const { registerJobRecoveries } = await import('@/server/jobs/service');
    const { JOB_RECOVERIES } = await import('@/server/jobs/handlers/recoveries');
    registerJobRecoveries(JOB_RECOVERIES);
  }
}
