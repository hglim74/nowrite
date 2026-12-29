// lint:deps 회귀 테스트용 예제(D-321). 위반: domain-no-llm
import { llmClient } from '../../llm/client';

export const episodeService = llmClient;
