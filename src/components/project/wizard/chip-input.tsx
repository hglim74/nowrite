'use client';

// 칩 입력(11 5.2 `ChipInput`, 03 FR-101). Enter·쉼표로 추가하고 × 버튼으로 지운다. 중복은 대소문자 무시로 지운다.
import { X } from 'lucide-react';
import { type KeyboardEvent, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { addChips } from './wizard-state';

export function ChipInput({
  id,
  chips,
  onChange,
  placeholder,
  invalid,
  describedBy,
}: Readonly<{
  id: string;
  chips: readonly string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  invalid: boolean;
  describedBy?: string;
}>) {
  const [draft, setDraft] = useState('');

  const commit = (text: string) => {
    if (text.trim() === '') return;
    onChange(addChips(chips, text));
    setDraft('');
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // 한글 조합 중 Enter는 조합 확정이므로 칩을 만들지 않는다.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      commit(draft);
    } else if (event.key === 'Backspace' && draft === '' && chips.length > 0) {
      onChange(chips.slice(0, -1));
    }
  };

  const handleChange = (value: string) => {
    // 붙여 넣은 "a, b, c"처럼 쉼표가 들어오면 마지막 조각만 입력칸에 남긴다.
    if (!value.includes(',')) {
      setDraft(value);
      return;
    }
    const lastComma = value.lastIndexOf(',');
    onChange(addChips(chips, value.slice(0, lastComma)));
    setDraft(value.slice(lastComma + 1));
  };

  return (
    <div className="flex flex-col gap-2">
      {chips.length > 0 && (
        <ul aria-label="입력한 항목" className="flex flex-wrap gap-2">
          {chips.map((chip) => (
            <li
              key={chip}
              data-testid="chip"
              className="flex items-center gap-1 rounded-full border bg-secondary py-0.5 pr-1 pl-3 text-sm"
            >
              {chip}
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`${chip} 삭제`}
                onClick={() => {
                  onChange(chips.filter((item) => item !== chip));
                }}
              >
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Input
        id={id}
        value={draft}
        placeholder={placeholder}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        onChange={(event) => {
          handleChange(event.target.value);
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => {
          commit(draft);
        }}
      />
    </div>
  );
}
