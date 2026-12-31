import { describe, expect, it } from 'vitest';

import {
  DOCUMENT_STATUSES,
  DOCUMENT_TYPES,
  type DocumentStatus,
  type DocumentType,
  type StaleReason,
} from '@/db/schema/enums';
import {
  evaluateWritingGate,
  type WritingGateDocumentInput,
} from '@/server/domain/document/writing-gate';

// 지정하지 않은 문서는 approved. stale이면 staleReason 기본값은 upstream_changed.
const documents = (
  overrides: Partial<Record<DocumentType, DocumentStatus | [DocumentStatus, StaleReason]>> = {},
): WritingGateDocumentInput[] =>
  DOCUMENT_TYPES.map((type) => {
    const override = overrides[type] ?? 'approved';
    const [status, staleReason] = Array.isArray(override)
      ? override
      : [override, override === 'stale' ? ('upstream_changed' as const) : null];
    return { type, status, staleReason };
  });

describe('집필 게이트 판정(02 4.1, FR-151)', () => {
  it('AC-151-3 6종이 모두 approved이면 열린다', () => {
    expect(evaluateWritingGate(documents())).toEqual({ open: true, blockingDocuments: [] });
  });

  it('AC-151-1 ⑥만 in_review이면 닫히고 ⑥만 막는 문서로 나온다', () => {
    expect(evaluateWritingGate(documents({ style_guide: 'in_review' }))).toEqual({
      open: false,
      blockingDocuments: [{ type: 'style_guide', status: 'in_review' }],
    });
  });

  it('AC-151-2 6종 승인 후 ②가 편집되어 draft이면 닫힌다', () => {
    expect(evaluateWritingGate(documents({ worldbuilding: 'draft' }))).toEqual({
      open: false,
      blockingDocuments: [{ type: 'worldbuilding', status: 'draft' }],
    });
  });

  it.each(DOCUMENT_STATUSES.filter((status) => status !== 'approved'))(
    'FR-151 문서 하나라도 %s이면 닫힌다',
    (status) => {
      expect(evaluateWritingGate(documents({ characters: status })).open).toBe(false);
    },
  );

  it('FR-151 stale 문서는 staleReason을 함께 돌려주고 다른 상태는 넣지 않는다', () => {
    const gate = evaluateWritingGate(
      documents({
        project_brief: ['stale', 'project_settings_changed'],
        arc_structure: 'copyright_check',
        episode_outline: ['stale', 'plan_revision'],
      }),
    );
    expect(gate.blockingDocuments).toEqual([
      { type: 'project_brief', status: 'stale', staleReason: 'project_settings_changed' },
      { type: 'arc_structure', status: 'copyright_check' },
      { type: 'episode_outline', status: 'stale', staleReason: 'plan_revision' },
    ]);
  });

  it('FR-151 stale인데 staleReason이 null이면 staleReason 키를 넣지 않는다', () => {
    const input = documents().map((doc) =>
      doc.type === 'characters' ? { ...doc, status: 'stale' as const } : doc,
    );
    expect(evaluateWritingGate(input).blockingDocuments).toEqual([
      { type: 'characters', status: 'stale' },
    ]);
  });

  it('FR-151 막는 문서는 입력 순서와 무관하게 위상 순서(①②③④⑤⑥)로 나온다', () => {
    const input = documents({
      project_brief: 'draft',
      worldbuilding: 'in_review',
      characters: 'blocked',
      arc_structure: 'draft',
      episode_outline: 'in_review',
      style_guide: 'draft',
    }).reverse();
    expect(evaluateWritingGate(input).blockingDocuments.map((doc) => doc.type)).toEqual([
      'project_brief',
      'worldbuilding',
      'characters',
      'arc_structure',
      'episode_outline',
      'style_guide',
    ]);
  });

  it('02 4.1 proposed 회차 조정 대기는 문서 상태만 보므로 ④⑤가 approved면 열려 있다', () => {
    // 게이트 입력은 문서 상태뿐이다. 조정 승인(TP-03) 뒤 ④⑤가 stale이 되어야 닫힌다.
    expect(evaluateWritingGate(documents()).open).toBe(true);
    expect(
      evaluateWritingGate(
        documents({
          arc_structure: ['stale', 'plan_revision'],
          episode_outline: ['stale', 'plan_revision'],
        }),
      ).open,
    ).toBe(false);
  });

  it('FR-151 문서 type이 누락되면 불변식 위반으로 예외를 던진다', () => {
    const input = documents().filter((doc) => doc.type !== 'arc_structure');
    expect(() => evaluateWritingGate(input)).toThrow(/누락: arc_structure/);
  });

  it('FR-151 문서 type이 중복되면 불변식 위반으로 예외를 던진다', () => {
    const input = [...documents(), { type: 'worldbuilding', status: 'draft', staleReason: null }];
    expect(() => evaluateWritingGate(input as WritingGateDocumentInput[])).toThrow(
      /중복됨: worldbuilding/,
    );
  });

  it('FR-151 알 수 없는 type이 섞이면 불변식 위반으로 예외를 던진다', () => {
    const input = [
      ...documents(),
      { type: 'unknown_doc', status: 'approved', staleReason: null },
    ] as unknown as WritingGateDocumentInput[];
    expect(() => evaluateWritingGate(input)).toThrow(/누락: 없음/);
  });
});
