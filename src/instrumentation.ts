// Next 서버 시작 훅(Next instrumentation 규약). register()가 끝나야 요청을 받는다.
export async function register(): Promise<void> {
  // EC-DOC-04: 의존 그래프에 순환이 있으면 서버를 시작하지 않는다(D-616). Edge 번들에는 넣지 않는다.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { assertDocumentGraph } = await import('@/server/domain/document');
    assertDocumentGraph();
  }
}
