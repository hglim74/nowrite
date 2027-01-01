// 문서 에디터 오른쪽 패널·모달 규칙(11 5.4·7.3, 03 FR-121·122·126·130~132, 06 FR-461). 순수 함수만 본다.
import { describe, expect, it } from 'vitest';

import {
  APPROVAL_DECISION_LABELS,
  approvalImpactMessage,
  approvalSuccessMessages,
  approveDialogTitle,
  approveMode,
  canConfirmApproval,
  canSendInstruction,
  counterLine,
  type DocumentVersionListItem,
  INSTRUCTION_MAX,
  needsImpactConfirm,
  REASON_MAX,
  reviseBubbles,
  revertLabel,
  versionBadges,
} from '@/lib/ui/document-panels';

const version = (patch: Partial<DocumentVersionListItem>): DocumentVersionListItem => ({
  id: 'v',
  versionNo: 1,
  source: 'user_edit',
  charCount: 10,
  verdict: null,
  isApproved: false,
  instruction: null,
  createdAt: '2027-01-01T00:00:00.000Z',
  ...patch,
});

describe('FR-122 AI 수정 패널', () => {
  it('FR-122 ai_revise 버전만 오래된 것부터, "변경 보기"는 직전 버전 ↔ 대상', () => {
    const items = [
      version({ id: 'v4', versionNo: 4, source: 'ai_revise', instruction: '대사 줄여' }),
      version({ id: 'v3', versionNo: 3, source: 'user_edit' }),
      version({ id: 'v2', versionNo: 2, source: 'ai_revise', instruction: '속도 올려' }),
      version({ id: 'v1', versionNo: 1, source: 'ai_generate' }),
    ];
    const bubbles = reviseBubbles(items);
    expect(bubbles.map((bubble) => bubble.versionNo)).toEqual([2, 4]);
    expect(bubbles[0]).toMatchObject({
      instruction: '속도 올려',
      diff: { leftVersionId: 'v1', rightVersionId: 'v2' },
    });
    expect(bubbles[1]?.diff).toEqual({ leftVersionId: 'v3', rightVersionId: 'v4' });
  });

  it('FR-122 직전 버전이 목록에 없으면 "변경 보기"가 없다', () => {
    const [bubble] = reviseBubbles([version({ id: 'v5', versionNo: 5, source: 'ai_revise' })]);
    expect(bubble?.diff).toBeNull();
    expect(bubble?.instruction).toBe('');
  });

  it('FR-122 지시문은 trim 뒤 1~4,000자(코드포인트)', () => {
    expect(canSendInstruction('   ')).toBe(false);
    expect(canSendInstruction(' 가 ')).toBe(true);
    expect(canSendInstruction('가'.repeat(INSTRUCTION_MAX))).toBe(true);
    expect(canSendInstruction('가'.repeat(INSTRUCTION_MAX + 1))).toBe(false);
    expect(canSendInstruction('😀'.repeat(INSTRUCTION_MAX))).toBe(true);
  });

  it('FR-122 글자 수 표시는 천 단위 쉼표', () => {
    expect(counterLine('가나다', INSTRUCTION_MAX)).toBe('3/4,000');
  });
});

describe('FR-126 버전 패널', () => {
  it('FR-126 현재·승인본 배지', () => {
    expect(versionBadges({ id: 'a', isApproved: true }, 'a')).toEqual(['현재', '승인본']);
    expect(versionBadges({ id: 'b', isApproved: false }, 'a')).toEqual([]);
  });

  it('FR-126 현재 버전 행은 되돌리기 없음, 승인본 행은 하위 문서 영향 없음 문구', () => {
    expect(revertLabel({ id: 'a', isApproved: false }, 'a')).toBeNull();
    expect(revertLabel({ id: 'b', isApproved: true }, 'a')).toBe(
      '승인본으로 되돌리기(하위 문서 영향 없음)',
    );
    expect(revertLabel({ id: 'c', isApproved: false }, 'a')).toBe('이 버전으로 되돌리기');
  });

  it('FR-132 승인 이력 결정 라벨', () => {
    expect(APPROVAL_DECISION_LABELS).toEqual({ approve: '승인', request_changes: '수정 요청' });
  });
});

describe('FR-130 승인 모달(11 7.3)', () => {
  it('FR-130 전파가 있고 stale 대상·회차 초기화가 있을 때만 영향 확인 단계', () => {
    expect(
      needsImpactConfirm({ propagates: true, staleDocuments: ['characters'], resetEpisode: null }),
    ).toBe(true);
    expect(needsImpactConfirm({ propagates: true, staleDocuments: [], resetEpisode: 12 })).toBe(
      true,
    );
    expect(needsImpactConfirm({ propagates: true, staleDocuments: [], resetEpisode: null })).toBe(
      false,
    );
    expect(
      needsImpactConfirm({ propagates: false, staleDocuments: ['characters'], resetEpisode: 3 }),
    ).toBe(false);
  });

  it('FR-130 영향 문구 "승인하면 ③④⑤⑥이 재검토 필요 상태가 되고, 진행 중인 12화가 비트 초안으로 돌아갑니다."', () => {
    expect(
      approvalImpactMessage({
        propagates: true,
        staleDocuments: ['episode_outline', 'characters', 'arc_structure', 'style_guide'],
        resetEpisode: 12,
      }),
    ).toBe('승인하면 ③④⑤⑥이 재검토 필요 상태가 되고, 진행 중인 12화가 비트 초안으로 돌아갑니다.');
    expect(
      approvalImpactMessage({
        propagates: true,
        staleDocuments: ['characters'],
        resetEpisode: null,
      }),
    ).toBe('승인하면 ③이 재검토 필요 상태가 됩니다.');
    expect(approvalImpactMessage({ propagates: true, staleDocuments: [], resetEpisode: 2 })).toBe(
      '승인하면 진행 중인 2화가 비트 초안으로 돌아갑니다.',
    );
  });

  it('COPYRIGHT_BLOCKED block·미검사 판정은 승인 모달을 열지 않는다(11 7.3-2)', () => {
    expect(approveMode('pass')).toBe('pass');
    expect(approveMode('warn')).toBe('warn');
    expect(approveMode('block')).toBeNull();
    expect(approveMode('unchecked')).toBeNull();
  });

  it('FR-461 warn 모달 제목과 pass 모달 제목', () => {
    expect(approveDialogTitle('warn', '③ 인물 설정')).toBe('저작권 경고 확인 후 승인');
    expect(approveDialogTitle('pass', '③ 인물 설정')).toBe('③ 인물 설정 승인');
  });

  it('FR-461 G-REASON warn은 trim(NFC) 10자 이상, pass는 사유 선택, 둘 다 2,000자 이하', () => {
    expect(canConfirmApproval('pass', '')).toBe(true);
    expect(canConfirmApproval('warn', '   짧은 사유   ')).toBe(false);
    expect(canConfirmApproval('warn', '관용구라서 바꿨습니다')).toBe(true);
    // NFD 한글(자모 분리)도 NFC로 센다
    expect(canConfirmApproval('warn', '가나다라마바사아자'.normalize('NFD') + '차')).toBe(true);
    expect(canConfirmApproval('pass', 'a'.repeat(REASON_MAX + 1))).toBe(false);
    expect(canConfirmApproval('warn', 'a'.repeat(REASON_MAX))).toBe(true);
  });

  it('FR-130 성공 안내: stale 대상, 승인으로 게이트가 새로 열렸을 때만 "집필 게이트가 열렸습니다"', () => {
    expect(
      approvalSuccessMessages(
        { staleDocuments: ['characters', 'worldbuilding'], writingGate: { open: false } },
        false,
      ),
    ).toEqual(['②③이 재검토 필요 상태가 되었습니다']);
    expect(
      approvalSuccessMessages({ staleDocuments: [], writingGate: { open: true } }, false),
    ).toEqual(['집필 게이트가 열렸습니다']);
    expect(
      approvalSuccessMessages({ staleDocuments: [], writingGate: { open: true } }, true),
    ).toEqual([]);
  });
});
