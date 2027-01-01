import 'server-only';

// 입력 중 미리보기(06 FR-411, 08 P-07·P-08). L1만 동기로 돌리고(LLM 없음, 서버 처리 목표 ≤ 50ms) 저장하지 않는다.
// 06 FR-410: 사전 항목·인용부호 대상만 보여 주고 L2 힌트는 내보내지 않는다. 구간은 trim한 입력의 NFC 코드포인트 기준이다.
import type { InputFilterPreviewFinding } from '../schemas';
import { detectL1 } from './l1';
import { getLexiconIndex, type LexiconIndex } from './lexicon';

export function previewInputFilter(
  text: string,
  index: LexiconIndex = getLexiconIndex(),
): { findings: InputFilterPreviewFinding[] } {
  if (text.trim() === '') return { findings: [] };
  return {
    findings: detectL1(text, index).findings.map((f) => ({
      start: f.start,
      end: f.end,
      kind: f.kind,
      name: f.name,
      ...(f.patternId === undefined ? {} : { patternId: f.patternId }),
    })),
  };
}
