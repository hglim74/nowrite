'use client';

// 문서 에디터 `MarkdownEditor`(11 8.1, D-153). 단일 CodeMirror 6: 줄 바꿈 표시, Markdown 문법 강조, 검색(Ctrl/Cmd+F),
// 저장 단축키(Ctrl/Cmd+S), 읽기 전용 전환. 원문 = 편집 상태라 서버 오프셋 강조(8.2)를 그대로 얹을 수 있다.
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { EditorState, RangeSetBuilder } from '@codemirror/state';
import { Decoration, EditorView, keymap } from '@codemirror/view';
import CodeMirror from '@uiw/react-codemirror';
import { useImperativeHandle, useMemo, useRef, type Ref } from 'react';

import { HIGHLIGHT_CLASS, type HighlightRange } from '@/lib/ui/copyright-panel';

const HIGHLIGHT_TITLE: Record<HighlightRange['verdict'], string> = {
  block: '저작권 차단 구간',
  warn: '저작권 경고 구간',
};

// 11 8.2 저작권 강조. 색만으로 구분하지 않도록 title을 단다. 클릭은 `data-finding-id`로 찾는다.
const highlightDecorations = (ranges: readonly HighlightRange[], length: number) => {
  const builder = new RangeSetBuilder<Decoration>();
  for (const range of [...ranges].sort((a, b) => a.from - b.from || a.to - b.to)) {
    const to = Math.min(range.to, length);
    if (range.from >= to) continue;
    builder.add(
      range.from,
      to,
      Decoration.mark({
        class: HIGHLIGHT_CLASS[range.verdict],
        attributes: {
          'data-finding-id': range.findingId,
          'data-verdict': range.verdict,
          title: HIGHLIGHT_TITLE[range.verdict],
        },
      }),
    );
  }
  return builder.finish();
};

export interface MarkdownEditorHandle {
  // 목차 클릭 → 해당 줄(1부터)로 스크롤하고 커서를 둔다(11 8.1).
  scrollToLine: (line: number) => void;
  // 저작권 카드 클릭 → 본문 위치(UTF-16)로 스크롤하고 범위를 선택한다(11 8.2).
  scrollToRange: (from: number, to: number) => void;
}

export function MarkdownEditor({
  ref,
  value,
  readOnly,
  label,
  onChange,
  onSave,
  highlights = [],
  onHighlightClick,
}: Readonly<{
  ref?: Ref<MarkdownEditorHandle>;
  value: string;
  readOnly: boolean;
  label: string;
  onChange: (value: string) => void;
  onSave: () => void;
  highlights?: readonly HighlightRange[];
  onHighlightClick?: (findingId: string) => void;
}>) {
  const viewRef = useRef<EditorView | null>(null);

  useImperativeHandle(ref, () => ({
    scrollToLine: (line: number) => {
      const view = viewRef.current;
      if (view === null) return;
      const target = view.state.doc.line(Math.min(Math.max(line, 1), view.state.doc.lines));
      view.dispatch({
        selection: { anchor: target.from },
        effects: EditorView.scrollIntoView(target.from, { y: 'start' }),
      });
      view.focus();
    },
    scrollToRange: (from: number, to: number) => {
      const view = viewRef.current;
      if (view === null) return;
      const length = view.state.doc.length;
      const anchor = Math.min(from, length);
      view.dispatch({
        selection: { anchor, head: Math.min(to, length) },
        effects: EditorView.scrollIntoView(anchor, { y: 'center' }),
      });
      view.focus();
    },
  }));

  const decorations = useMemo(
    () => EditorView.decorations.of(highlightDecorations(highlights, value.length)),
    // 강조는 편집하지 않은 상태에서만 주어지므로(11 8.2) 값이 바뀌면 범위도 새로 받는다.
    [highlights, value.length],
  );

  const extensions = useMemo(
    () => [
      history(),
      markdown(),
      search({ top: true }),
      highlightSelectionMatches(),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ 'aria-label': label }),
      keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
      EditorState.readOnly.of(readOnly),
      decorations,
    ],
    [label, readOnly, decorations],
  );

  // Ctrl/Cmd+S는 편집 영역에서 올라온 keydown을 감싼 요소가 받는다(확장을 매 렌더 다시 만들지 않도록 키맵 밖에 둔다).
  return (
    <div
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          onSave();
        }
      }}
      // 강조 구간 클릭 → 저작권 카드 연동(11 8.2). 강조 요소의 `data-finding-id`로 찾는다.
      onClick={(event) => {
        const target = event.target instanceof Element ? event.target : null;
        const id = target?.closest('[data-finding-id]')?.getAttribute('data-finding-id');
        if (id !== null && id !== undefined) onHighlightClick?.(id);
      }}
    >
      <CodeMirror
        value={value}
        onChange={onChange}
        onCreateEditor={(view) => {
          viewRef.current = view;
        }}
        extensions={extensions}
        editable={!readOnly}
        basicSetup={false}
        minHeight="24rem"
        className="overflow-hidden rounded-md border text-sm"
        data-testid="markdown-editor"
        data-readonly={readOnly ? 'true' : 'false'}
      />
    </div>
  );
}
