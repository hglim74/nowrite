import 'server-only';

// 구조 검사 경고 수집기(03 FR-110-3). 문서 type별 분석기가 섹션을 꺼내고 규칙 위반을 경고로 쌓는다.
import type { StructureWarning, StructureWarningCode } from '@/db/schema/json-types';

import { charLength, parseFields, splitH2, splitH3, type Section } from './markdown';
import type { H3Entry } from './parsed';

// validateDocumentStructure의 세 번째 인자(03 FR-110-3 `project`). FR-114~116 검사가 쓰는 프로젝트 값만 담는다.
export interface StructureCheckProject {
  totalEpisodes: number;
  forbiddenElements: readonly string[];
  // ④ 승인본 떡밥 ID 목록. ④ 승인본이 없으면 null이고 ⑤ 떡밥 ID 검사를 건너뛴다(D-715)
  approvedForeshadowingIds: readonly string[] | null;
}

export class StructureCollector {
  readonly warnings: StructureWarning[] = [];
  private readonly sections: Section[];

  constructor(
    markdown: string,
    // null이면 parseDocument 호출이라 프로젝트 값이 필요한 검사를 건너뛴다
    readonly project: StructureCheckProject | null,
  ) {
    this.sections = splitH2(markdown);
  }

  warn(code: StructureWarningCode, section: string, message: string): void {
    this.warnings.push({ code, section, message });
  }

  // 필수 섹션 본문. 없으면 `section_missing`, 제목만 있으면 `section_empty`를 남기고 null.
  // 같은 제목이 여러 번이면 첫 섹션을 쓴다. 선택 섹션은 없을 때 경고하지 않는다.
  section(title: string, options: { optional?: boolean } = {}): string | null {
    const found = this.sections.find((s) => s.title === title);
    if (!found) {
      if (!options.optional)
        this.warn('section_missing', title, `필수 섹션 "## ${title}"이 없습니다.`);
      return null;
    }
    if (found.body === '') {
      this.warn('section_empty', title, `"## ${title}" 섹션에 내용이 없습니다.`);
      return null;
    }
    return found.body;
  }

  // 개수 범위 검사. max를 생략하면 상한 없음.
  count(section: string, label: string, actual: number, min: number, max?: number): void {
    if (actual < min) {
      this.warn(
        'min_count',
        section,
        `${label}이(가) ${String(actual)}개입니다. ${String(min)}개 이상이어야 합니다.`,
      );
    } else if (max !== undefined && actual > max) {
      this.warn(
        'max_count',
        section,
        `${label}이(가) ${String(actual)}개입니다. ${String(max)}개 이하여야 합니다.`,
      );
    }
  }

  // 글자 수 범위 검사(코드 포인트).
  length(section: string, label: string, text: string, min: number, max: number): void {
    const n = charLength(text);
    if (n < min)
      this.warn(
        'min_count',
        section,
        `${label}이(가) ${String(n)}자입니다. ${String(min)}자 이상이어야 합니다.`,
      );
    else if (n > max)
      this.warn(
        'max_count',
        section,
        `${label}이(가) ${String(n)}자입니다. ${String(max)}자 이하여야 합니다.`,
      );
  }

  // H3 항목의 필수 필드 존재 검사. 빠진 필드가 있으면 `format_invalid`.
  requireFields(section: string, entry: H3Entry, required: readonly string[]): void {
    const missing = required.filter((name) => (entry.fields[name] ?? '') === '');
    if (missing.length > 0) {
      this.warn(
        'format_invalid',
        section,
        `"${entry.title}" 항목에 필드 ${missing.map((m) => `"${m}"`).join(', ')}이(가) 없습니다.`,
      );
    }
  }
}

// 섹션 본문의 H3 항목을 { title, fields, body }로 읽는다.
export const h3Entries = (body: string): H3Entry[] =>
  splitH3(body).items.map((item) => ({
    title: item.title,
    fields: parseFields(item.body),
    body: item.body,
  }));

// 같은 값이 2번 이상 나온 것(처음 나온 순서).
export const duplicates = (values: readonly string[]): string[] => {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) dup.add(value);
    seen.add(value);
  }
  return [...dup];
};

// 표 헤더가 기대값과 정확히 같은지(앞뒤 공백 무시).
export const headerMatches = (header: readonly string[], expected: readonly string[]): boolean =>
  header.length === expected.length && header.every((cell, i) => cell === expected[i]);

export const formatHeader = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;
