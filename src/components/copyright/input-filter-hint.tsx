'use client';

// 입력창 인라인 경고(06 FR-412, 11 11장 `InputFilterHint`). 미리보기 발견이 있으면 입력창 아래에 노란 경고 줄을 보이고,
// 감지된 부분에 물결 밑줄을 긋는다. 입력창 자체에는 겹쳐 그리지 않고 경고 줄 안에 입력을 다시 보여 밑줄을 긋는다(D-745).
import { TriangleAlert } from 'lucide-react';
import { useEffect } from 'react';

import { useInputFilterPreview } from '@/hooks/use-input-filter-preview';
import {
  INPUT_FILTER_DEBOUNCE_MS,
  type InputFilterPreviewFinding,
  inputFilterHintMessage,
  markedSegments,
} from '@/lib/ui/input-filter';

export function InputFilterHint({
  text,
  projectId = null,
  debounce = true,
  onFindingsChange,
}: Readonly<{
  text: string;
  projectId?: string | null;
  // 칩 입력은 추가 즉시, 글자 입력은 입력 정지 500ms 뒤 부른다(11 5.2).
  debounce?: boolean;
  onFindingsChange?: (findings: InputFilterPreviewFinding[]) => void;
}>) {
  const preview = useInputFilterPreview(text, {
    projectId,
    delayMs: debounce ? INPUT_FILTER_DEBOUNCE_MS : 0,
  });
  const { findings } = preview;

  useEffect(() => {
    onFindingsChange?.(findings);
  }, [findings, onFindingsChange]);

  if (findings.length === 0) return null;
  // 같은 이름·종류가 여러 번 나와도 문구는 1번만
  const messages = [...new Set(findings.map(inputFilterHintMessage))];
  return (
    <div
      data-testid="input-filter-hint"
      role="status"
      className="flex flex-col gap-1 rounded-md border border-yellow-300 bg-yellow-50 px-3 py-2 text-xs text-yellow-900"
    >
      <p className="break-all whitespace-pre-wrap text-muted-foreground">
        {markedSegments(preview.text, findings).map((segment, index) =>
          segment.marked ? (
            <mark
              // 구간은 입력 순서대로 고정이라 index 키로 충분하다.
              key={index}
              data-testid="input-filter-mark"
              className="bg-transparent text-yellow-900 underline decoration-yellow-600 decoration-wavy underline-offset-4"
            >
              {segment.text}
            </mark>
          ) : (
            <span key={index}>{segment.text}</span>
          ),
        )}
      </p>
      {messages.map((message) => (
        <p key={message} className="flex items-start gap-1">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          <span>{message}</span>
        </p>
      ))}
    </div>
  );
}
