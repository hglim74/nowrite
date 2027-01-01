'use client';

// 문서 에디터 `MarkdownEditor`(11 8.1, D-153). 단일 CodeMirror 6: 줄 바꿈 표시, Markdown 문법 강조, 검색(Ctrl/Cmd+F),
// 저장 단축키(Ctrl/Cmd+S), 읽기 전용 전환. 원문 = 편집 상태라 서버 오프셋 강조(8.2)를 그대로 얹을 수 있다.
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import CodeMirror from '@uiw/react-codemirror';
import { useImperativeHandle, useMemo, useRef, type Ref } from 'react';

export interface MarkdownEditorHandle {
  // 목차 클릭 → 해당 줄(1부터)로 스크롤하고 커서를 둔다(11 8.1).
  scrollToLine: (line: number) => void;
}

export function MarkdownEditor({
  ref,
  value,
  readOnly,
  label,
  onChange,
  onSave,
}: Readonly<{
  ref?: Ref<MarkdownEditorHandle>;
  value: string;
  readOnly: boolean;
  label: string;
  onChange: (value: string) => void;
  onSave: () => void;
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
  }));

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
    ],
    [label, readOnly],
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
