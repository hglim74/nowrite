// lint:deps 회귀 테스트용 예제(D-321). 위반: no-circular(cycle-b ↔ cycle-a)
import { cycleA } from './cycle-a';

export const cycleB = (): string => typeof cycleA;
