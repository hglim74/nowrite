// lint:deps 회귀 테스트용 예제(D-321). 위반: llm-no-domain
import { projectApi } from '../domain/project';

export const llmClient = projectApi;
