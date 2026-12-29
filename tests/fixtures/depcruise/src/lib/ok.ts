// lint:deps 회귀 테스트용 예제(D-321). 허용: lib 안끼리
import { pure } from './bad';

export const okPure = typeof pure;
