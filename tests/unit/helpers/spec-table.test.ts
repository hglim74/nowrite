import { describe, expect, it } from 'vitest';

import {
  extractCodes,
  parseMarkdownTable,
  readSpecSection,
  sliceSection,
} from '../../helpers/spec-table';

describe('spec-table', () => {
  it('T-101 D-369 02 9.1 상태 코드값 표 → 7행, 첫 행 document_status 값 6개', () => {
    const rows = parseMarkdownTable(readSpecSection('spec/02-state-machines.md', '### 9.1'));
    expect(rows).toHaveLength(7);
    expect(extractCodes(rows[0]?.[0] ?? '')).toEqual(['document_status']);
    expect(extractCodes(rows[0]?.[1] ?? '')).toEqual([
      'draft',
      'copyright_check',
      'in_review',
      'approved',
      'blocked',
      'stale',
    ]);
  });

  it('T-101 D-369 08 6.1 HTTP 에러 코드 표 → 56행, 첫 행 VALIDATION_ERROR 400', () => {
    const rows = parseMarkdownTable(readSpecSection('spec/design/08-api.md', '### 6.1'));
    expect(rows).toHaveLength(56);
    expect(rows[0]?.slice(0, 2)).toEqual(['`VALIDATION_ERROR`', '400']);
  });

  it('T-101 D-369 08 6.3 작업 오류 코드 표 → 12행, 마지막 행 INTERNAL', () => {
    const rows = parseMarkdownTable(readSpecSection('spec/design/08-api.md', '### 6.3'));
    expect(rows).toHaveLength(12);
    expect(extractCodes(rows.at(-1)?.[0] ?? '')).toEqual(['INTERNAL']);
  });

  it('T-101 D-369 셀 안 \\| 이스케이프·빈 셀·tableIndex', () => {
    const section = [
      '| a | b | c |',
      '|---|:-:|---|',
      '| `x` \\| `y` |  | z |',
      '',
      '| k |',
      '|---|',
      '| v |',
    ].join('\n');
    expect(parseMarkdownTable(section)).toEqual([['`x` | `y`', '', 'z']]);
    expect(extractCodes('`x` | `y`')).toEqual(['x', 'y']);
    expect(parseMarkdownTable(section, 1)).toEqual([['v']]);
    expect(() => parseMarkdownTable(section, 2)).toThrow('[spec-table] 표 2번이 없음(표 2개)');
  });

  it('T-101 D-369 절 자르기: 같은 수준 이상 제목에서 끝, 하위 제목·코드 블록 # 줄은 포함', () => {
    const markdown = [
      '## 9. 목록',
      '### 9.1 첫째',
      'one',
      '#### 9.1.1 하위',
      '```',
      '# 코드 주석',
      '```',
      '### 9.10 열째',
      'ten',
      '## 10. 다음',
    ].join('\n');
    const section = sliceSection(markdown, '### 9.1');
    expect(section.split('\n')).toEqual([
      '### 9.1 첫째',
      'one',
      '#### 9.1.1 하위',
      '```',
      '# 코드 주석',
      '```',
    ]);
    expect(sliceSection(markdown, '### 9.10')).toBe('### 9.10 열째\nten');
    expect(() => sliceSection(markdown, '### 9.2')).toThrow(
      '[spec-table] 제목을 찾지 못함: ### 9.2',
    );
  });
});
