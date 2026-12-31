import 'server-only';

// 텍스트 출력 마커 파서(10 1.4.1·4.2, 09 10.2). `<<<NOTES>>>` 메모 분리와 `<<<BEAT k>>>` 구간 분할만 하는 순수 함수다.
// 마커는 줄 하나를 단독으로 차지할 때만 인정한다(앞뒤 공백·탭은 허용). 줄 중간의 마커 문자열은 본문으로 본다.
// 서두 제거와 warn 로그, 구간 순서·개수 검증 메시지(D-61)는 작업 핸들러(T-404)가 이 결과 위에서 한다(D-585).
import type { z } from 'zod';

import { DocumentTextOutput } from '../output-schemas/document';
import { BodyTextOutput } from '../output-schemas/episode';

const NOTES_MARKER = /^[ \t]*<<<NOTES>>>[ \t]*$/;
const BEAT_MARKER = /^[ \t]*<<<BEAT (\d+)>>>[ \t]*$/;
const NOTE_ITEM = /^[ \t]*- (.*)$/;

const normalizeNewlines = (text: string): string => text.replace(/\r\n?/g, '\n');

// 앞뒤 공백 줄을 걷어낸다. 첫 줄의 들여쓰기는 남긴다(10 4.2 파서 규칙).
const trimBlankLines = (text: string): string => text.replace(/^(?:[ \t]*\n)+/, '').trimEnd();

export interface SplitNotesResult {
  // 첫 `<<<NOTES>>>` 줄 앞 전부(서두 포함). 마커가 없으면 전문
  body: string;
  // `- ` 줄의 내용(앞뒤 공백 제거, 빈 항목 포함). 개수·길이 검증은 스키마가 한다
  notes: string[];
  // 마커 뒤에서 `- `로 시작하지 않는 비어 있지 않은 줄(10 1.4.1 형식 위반 판단용)
  strayNoteLines: string[];
}

export function splitNotes(text: string): SplitNotesResult {
  const lines = normalizeNewlines(text).split('\n');
  const markerAt = lines.findIndex((line) => NOTES_MARKER.test(line));
  if (markerAt === -1) {
    return { body: trimBlankLines(lines.join('\n')), notes: [], strayNoteLines: [] };
  }

  const notes: string[] = [];
  const strayNoteLines: string[] = [];
  for (const line of lines.slice(markerAt + 1)) {
    const item = NOTE_ITEM.exec(line);
    if (item) notes.push((item[1] ?? '').trim());
    else if (line.trim() !== '') strayNoteLines.push(line.trim());
  }
  return { body: trimBlankLines(lines.slice(0, markerAt).join('\n')), notes, strayNoteLines };
}

export interface BeatSection {
  beat: number;
  text: string;
}

export interface SplitBeatSectionsResult {
  // 첫 `<<<BEAT k>>>` 줄 앞 텍스트(서두). 마커가 하나도 없으면 전문
  preamble: string;
  // 마커가 나온 순서 그대로. 번호 순서·중복·개수 검증은 하지 않는다
  sections: BeatSection[];
}

export function splitBeatSections(body: string): SplitBeatSectionsResult {
  const preambleLines: string[] = [];
  const sections: { beat: number; lines: string[] }[] = [];
  for (const line of normalizeNewlines(body).split('\n')) {
    const marker = BEAT_MARKER.exec(line);
    if (marker) sections.push({ beat: Number(marker[1]), lines: [] });
    else (sections.at(-1)?.lines ?? preambleLines).push(line);
  }
  return {
    preamble: trimBlankLines(preambleLines.join('\n')),
    sections: sections.map(({ beat, lines }) => ({ beat, text: trimBlankLines(lines.join('\n')) })),
  };
}

export interface ParsedTextOutput<T> {
  result: z.ZodSafeParseResult<T>;
  // 버리기 전 서두. 비어 있지 않으면 핸들러가 warn 로그를 남긴다(09 10.2)
  preamble: string;
  strayNoteLines: string[];
}

// 문서 생성(P-DOC·P-DOC-RB) 텍스트 출력 → DocumentTextOutput. 문서는 구간 마커가 없어 서두 판단은 핸들러가 한다.
export function toDocumentTextOutput(text: string): ParsedTextOutput<DocumentTextOutput> {
  const { body, notes, strayNoteLines } = splitNotes(text);
  return {
    result: DocumentTextOutput.safeParse({ markdown: body, notes }),
    preamble: '',
    strayNoteLines,
  };
}

// 본문 생성·분량 재조정(P-BODY·P-LEN) 텍스트 출력 → BodyTextOutput. 마커 앞 서두는 결과에서 뺀다.
export function toBodyTextOutput(text: string): ParsedTextOutput<BodyTextOutput> {
  const { body, notes, strayNoteLines } = splitNotes(text);
  const { preamble, sections } = splitBeatSections(body);
  return {
    result: BodyTextOutput.safeParse({
      segments: sections.map(({ beat, text: sectionText }) => ({
        beatIndex: beat,
        text: sectionText,
      })),
      notes,
    }),
    preamble,
    strayNoteLines,
  };
}
