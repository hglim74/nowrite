import 'server-only';

// 기획 문서 텍스트 출력(10 3.9 마지막 줄). parse/markers.ts가 Markdown과 NOTES를 나눈 결과다.
// 3.9 파싱 스키마(parseDocument 결과)는 domain/document/structure/parsed.ts에 있다(D-715).
import { z } from 'zod';

export const DocumentTextOutput = z.strictObject({
  markdown: z.string().min(1).max(200_000),
  notes: z.array(z.string()).max(5),
});
export type DocumentTextOutput = z.infer<typeof DocumentTextOutput>;
