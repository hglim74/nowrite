import 'server-only';

// 고유명사 검사 입력(06 FR-420). ①②③은 LLM 없이 결정적으로 후보를 만들고(①제목 후보+프로젝트 제목, ②③ 03 FR-160 파서),
// ④⑤⑥은 P-CR-PN-X가 거를 설정 사전 이름·별칭을 넘긴다. copyright 모듈은 문서 구조를 모르므로 여기서 만든다(01 3.3).
import { asc, eq } from 'drizzle-orm';

import type { DbOrTx } from '@/db/client';
import { scoped } from '@/db/owner-scope';
import { dictionaryEntries } from '@/db/schema';
import type { DocumentType } from '@/db/schema/enums';
import {
  type ProperNounCandidate,
  type ProperNounDictionaryEntry,
  type ProperNounKind,
  type RawProperNoun,
  toCandidates,
} from '@/server/domain/copyright';

import { extractDictionaryEntries } from './dictionary';
import { DEFAULT_TITLE } from './default-title';
import { parseDocument } from './structure';

// 10 5.2.1 설정 사전 목록 상한
export const PROPER_NOUN_DICTIONARY_MAX_CHARS = 10_000;

// 06 FR-420 ② 검사 분류. 물품·사건·기타는 빼고 인물은 ②에서도 검사한다.
const GLOSSARY_KINDS: ReadonlySet<string> = new Set<ProperNounKind>([
  'person',
  'place',
  'organization',
  'ability',
]);

// 목록 항목의 Markdown 강조 표시만 지운다(예: **검은 탑의 서기**)
const plainTitle = (item: string): string => item.replace(/[*_`]/gu, '').trim();

// ①②③이면 후보 목록, 그 밖은 null(P-CR-PN-X 추출 경로).
export function properNounSeedsOf(
  docType: DocumentType,
  content: string,
  projectTitle: string,
): ProperNounCandidate[] | null {
  let names: RawProperNoun[];
  switch (docType) {
    case 'project_brief': {
      const parsed = parseDocument('project_brief', content);
      const titles =
        parsed.type === 'project_brief' && parsed.data.titleCandidates !== null
          ? parsed.data.titleCandidates.map(plainTitle)
          : [];
      // AC-420-3: 기본 제목("제목 미정 YYYY-MM-DD")은 후보가 아니다
      if (!DEFAULT_TITLE.test(projectTitle)) titles.push(projectTitle);
      names = titles.map((name) => ({ name, kind: 'title' as const }));
      break;
    }
    case 'worldbuilding':
    case 'characters':
      names = extractDictionaryEntries(docType, content)
        .filter((entry) => GLOSSARY_KINDS.has(entry.kind))
        .flatMap((entry) =>
          [entry.name, ...entry.aliases].map((name) => ({
            name,
            kind: entry.kind as ProperNounKind,
          })),
        );
      break;
    default:
      return null;
  }
  return toCandidates(content, names, 'parsed');
}

// 프로젝트의 현재 설정 사전(승인본에서 만든 행, 03 FR-160) 이름·별칭. 이름순, 목록 글자 수 10,000자까지.
export async function loadProperNounDictionary(
  db: DbOrTx,
  ownerId: string,
  projectId: string,
): Promise<ProperNounDictionaryEntry[]> {
  const rows = await scoped(db, ownerId)
    .select({ name: dictionaryEntries.name, aliases: dictionaryEntries.aliases })
    .from(dictionaryEntries, eq(dictionaryEntries.projectId, projectId))
    .orderBy(asc(dictionaryEntries.normalizedName), asc(dictionaryEntries.id));
  const out: ProperNounDictionaryEntry[] = [];
  let chars = 0;
  for (const row of rows) {
    const line = `- ${row.name} (별칭: ${row.aliases.join(', ')})`.length + 1;
    if (chars + line > PROPER_NOUN_DICTIONARY_MAX_CHARS) break;
    chars += line;
    out.push({ name: row.name, aliases: row.aliases });
  }
  return out;
}
