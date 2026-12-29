// lint:deps 회귀 테스트용 예제(D-321). 위반: lib-pure(다른 src 폴더)
import { configValue } from '../server/config/values';

export const pure = configValue;
