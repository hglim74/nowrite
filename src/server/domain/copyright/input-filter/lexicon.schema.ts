import 'server-only';

// 입력 필터 사전 스키마(10 9.1, 06 FR-410 L1-b). CI 사전 검증(10 9.3-3)과 서버 로더가 같이 쓴다.
import { z } from 'zod';

// 10 9.2 출시 시점 최소 항목 수
export const LEXICON_MIN_ENTRIES = 300;

export const LexiconEntry = z.strictObject({
  id: z.string().regex(/^LX-\d{4}$/),
  name: z.string().min(1).max(60),
  aliases: z.array(z.string().min(1).max(60)).max(10),
  kind: z.enum(['real_author', 'existing_work', 'existing_character', 'real_person']),
  exactOnly: z.boolean(),
  // 사전 버전
  addedIn: z.string(),
});
export type LexiconEntry = z.infer<typeof LexiconEntry>;

export const Lexicon = z.strictObject({
  version: z.string().regex(/^\d{8}\.\d+$/),
  entries: z.array(LexiconEntry).min(LEXICON_MIN_ENTRIES),
});
export type Lexicon = z.infer<typeof Lexicon>;
