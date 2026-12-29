// lint:deps 회귀 테스트용 예제(D-321). 위반: client-no-server
import { respond } from '../server/http/respond';

export const button = respond;
