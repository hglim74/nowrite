import 'server-only';

// JSON 출력 공통 조각(10 1.4.2). 모든 객체는 strict(additionalProperties: false)이고 optional 필드는 쓰지 않는다(D-140).
import { z } from 'zod';

export const Notes = z.array(z.string().min(1).max(150)).max(5); // 합계 300자 이하는 도메인 검증
export const Quote = z.string().min(1).max(300); // 대상 텍스트에서 그대로 복사
export const Reason = z.string().min(1).max(300);
export const Confidence = z.enum(['high', 'medium', 'low']);
