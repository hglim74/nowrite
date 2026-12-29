// 01 7.3: 실패가 정상 흐름의 일부인 순수 함수의 반환 타입
export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };
export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });

// T-008 완료 조건 ② 확인용(버려지는 브랜치)
export const debugResult = (): void => {
  console.log('lint red check');
};
