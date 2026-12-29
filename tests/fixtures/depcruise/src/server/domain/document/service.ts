// lint:deps 회귀 테스트용 예제(D-321). 위반: no-cross-module-internals(도메인 안). 허용: copyright index
import { approvalRepository } from '../approval/repository';
import { copyrightApi } from '../copyright';

export const documentService = [approvalRepository, copyrightApi];
