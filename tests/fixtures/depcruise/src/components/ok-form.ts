// lint:deps 회귀 테스트용 예제(D-321). 허용: 클라이언트 폼용 도메인 schemas.ts(01 7.4)
import { projectSchema } from '../server/domain/project/schemas';

export const form = projectSchema;
