// lint:deps 회귀 테스트용 예제(D-321). 위반: no-circular(cycle-a ↔ cycle-b)
import { cycleB } from './cycle-b';

export const cycleA = (): string => cycleB();
