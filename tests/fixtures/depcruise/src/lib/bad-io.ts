// lint:deps 회귀 테스트용 예제(D-321). 위반: lib-pure(Node 내장 모듈)
import { readFileSync } from 'node:fs';

export const read = readFileSync;
