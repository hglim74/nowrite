// lint:deps 회귀 테스트용 예제(D-321). 위반: no-cross-module-internals(도메인 밖)
import { projectService } from '../server/domain/project/service';

export const action = projectService;
