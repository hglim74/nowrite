import 'server-only';

// ① 작품 기획서(03 FR-111) 파싱·구조 검사.
import type { StructureCollector } from './collector';
import { listItems, parseFields, splitCommaList } from './markdown';
import type { ProjectBriefParsed } from './parsed';

const S = {
  titleCandidates: '제목 후보',
  logline: '로그라인',
  genre: '장르',
  targetReaders: '타깃 독자',
  tone: '톤',
  coreAppeal: '핵심 재미 요소',
  differentiation: '차별점',
  synopsis: '시놉시스',
} as const;

// "**키워드**: 설명", "키워드: 설명", "키워드 — 설명" → { keyword, description }
const parseTone = (item: string): { keyword: string; description: string } => {
  const plain = item.replace(/\*\*/g, '');
  const match = /^(.+?)\s*(?:[:：]|\s[—–-]\s)\s*(.*)$/.exec(plain);
  if (!match) return { keyword: plain.trim(), description: '' };
  return { keyword: (match[1] ?? '').trim(), description: (match[2] ?? '').trim() };
};

// "관습: … → 이 작품: …" → { convention, thisWork }. 화살표가 없으면 읽지 못한 항목이다.
const parseDifferentiation = (item: string): { convention: string; thisWork: string } | null => {
  const parts = item.split(/\s*(?:→|->)\s*/);
  if (parts.length !== 2) return null;
  const strip = (value: string, label: RegExp) =>
    value.replace(/\*\*/g, '').replace(label, '').trim();
  const convention = strip(parts[0] ?? '', /^관습\s*[:：]\s*/);
  const thisWork = strip(parts[1] ?? '', /^이\s*작품\s*[:：]\s*/);
  if (convention === '' || thisWork === '') return null;
  return { convention, thisWork };
};

export const analyzeProjectBrief = (c: StructureCollector): ProjectBriefParsed => {
  const data: ProjectBriefParsed = {
    titleCandidates: null,
    logline: null,
    genre: null,
    targetReaders: null,
    tone: null,
    coreAppeal: null,
    differentiation: null,
    synopsis: null,
  };

  const titles = c.section(S.titleCandidates);
  if (titles !== null) {
    data.titleCandidates = listItems(titles);
    c.count(S.titleCandidates, '제목 후보', data.titleCandidates.length, 3, 5);
  }

  const logline = c.section(S.logline);
  if (logline !== null) {
    data.logline = logline;
    c.length(S.logline, '로그라인', logline, 1, 300);
  }

  const genre = c.section(S.genre);
  if (genre !== null) {
    const fields = parseFields(genre);
    const main = fields['메인 장르'] ?? '';
    const subGenres = splitCommaList(fields['하위장르'] ?? '');
    if (main === '') {
      c.warn('format_invalid', S.genre, '필드 "메인 장르"가 없습니다.');
    } else {
      data.genre = { main, subGenres };
    }
    c.count(S.genre, '하위장르', subGenres.length, 1, 3);
  }

  const readers = c.section(S.targetReaders);
  if (readers !== null) data.targetReaders = readers;

  const tone = c.section(S.tone);
  if (tone !== null) {
    data.tone = listItems(tone).map(parseTone);
    c.count(S.tone, '톤 키워드', data.tone.length, 3, 5);
  }

  const appeal = c.section(S.coreAppeal);
  if (appeal !== null) {
    data.coreAppeal = listItems(appeal);
    c.count(S.coreAppeal, '핵심 재미 요소', data.coreAppeal.length, 3, 5);
  }

  const diff = c.section(S.differentiation);
  if (diff !== null) {
    const items = listItems(diff);
    data.differentiation = [];
    for (const [i, item] of items.entries()) {
      const parsed = parseDifferentiation(item);
      if (parsed) data.differentiation.push(parsed);
      else
        c.warn(
          'format_invalid',
          S.differentiation,
          `${String(i + 1)}번째 항목이 "관습 → 이 작품" 형식이 아닙니다.`,
        );
    }
    c.count(S.differentiation, '차별점', items.length, 2, 4);
  }

  const synopsis = c.section(S.synopsis, { optional: true });
  if (synopsis !== null) {
    data.synopsis = synopsis;
    c.length(S.synopsis, '시놉시스', synopsis, 300, 2_000);
  }

  return data;
};
