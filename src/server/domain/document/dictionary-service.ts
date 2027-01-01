import 'server-only';

// 설정 사전 교체(03 FR-160, 07 5.8 갱신 규칙)와 검색(03 FR-161, 08 3.3 D-13).
// 교체는 ②③ 승인(TD-11) 트랜잭션 안에서 호출한다. 검색 순위는 앱이 매기고 SQL은 후보만 거른다(D-725).
import { and, asc, eq, gt, or, type SQL, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';

import { type DbOrTx, getDb, type Tx } from '@/db/client';
import { ownedBy, scoped } from '@/db/owner-scope';
import { dictionaryEntries, documents, documentVersions } from '@/db/schema';
import type { DictionaryEntryKind, DocumentType } from '@/db/schema/enums';
import { NotFoundError, ValidationError } from '@/server/errors';

import {
  type DictionarySourceType,
  extractDictionaryEntries,
  normalizeDictionaryKey,
} from './dictionary';
import type { SearchDictionaryQuery } from './schemas';

export interface ReplaceDictionaryInput {
  ownerId: string;
  projectId: string;
  sourceType: DictionarySourceType;
  sourceVersionId: string;
  content: string;
  now: Date;
}

// 그 문서를 출처로 하는 항목을 모두 지우고 승인본에서 다시 만든다. 만든 항목 수를 돌려준다.
export async function replaceDictionaryEntries(
  tx: Tx,
  { ownerId, projectId, sourceType, sourceVersionId, content, now }: ReplaceDictionaryInput,
): Promise<number> {
  await tx
    .delete(dictionaryEntries)
    .where(
      ownedBy(
        dictionaryEntries,
        ownerId,
        eq(dictionaryEntries.projectId, projectId),
        eq(dictionaryEntries.sourceDocumentType, sourceType),
      ),
    );
  const extracted = extractDictionaryEntries(sourceType, content);
  if (extracted.length === 0) return 0;
  await tx.insert(dictionaryEntries).values(
    extracted.map((entry) => ({
      id: uuidv7(),
      ownerId,
      projectId,
      ...entry,
      sourceDocumentType: sourceType,
      sourceVersionId,
      createdAt: now,
    })),
  );
  return extracted.length;
}

export type DictionaryMatchRank = 1 | 2 | 3 | 4;

// 08 3.3 D-13 항목
export interface DictionaryItem {
  id: string;
  name: string;
  aliases: string[];
  kind: DictionaryEntryKind;
  role: 'main' | 'supporting' | null;
  description: string;
  matchRank: DictionaryMatchRank | null;
  source: { docType: DocumentType; versionNo: number; section: string; stale: boolean };
}

export interface DictionarySearchResult {
  items: DictionaryItem[];
  nextCursor: string | null;
  truncated: boolean;
}

interface DictionaryCursor {
  name: string;
  id: string;
}

// 빈 검색어 목록 키셋 커서: [name, id]를 base64url JSON으로 감싼다(08 1.6).
export const encodeDictionaryCursor = ({ name, id }: DictionaryCursor): string =>
  Buffer.from(JSON.stringify([name, id]), 'utf8').toString('base64url');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const decodeDictionaryCursor = (value: string): DictionaryCursor | null => {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [name, id] = parsed as unknown[];
    if (typeof name !== 'string' || typeof id !== 'string' || !UUID_RE.test(id)) return null;
    const cursor = { name, id };
    return encodeDictionaryCursor(cursor) === value ? cursor : null;
  } catch {
    return null;
  }
};

const invalidField = (field: string, message: string) =>
  new ValidationError('VALIDATION_ERROR', {
    details: { fields: [{ field, code: 'custom', message }] },
  });

// 이름 가나다순 = 코드 포인트 순(한글 음절은 가나다 순서로 배열돼 있다). SQL은 COLLATE "C"로 같은 순서를 쓴다.
const compareCodePoints = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// 이름·별칭 정확 → 접두 → 부분 → 설명만. 어느 것도 아니면 null.
export const dictionaryMatchRank = (
  entry: { normalizedName: string; normalizedAliases: readonly string[]; description: string },
  normalizedQuery: string,
): DictionaryMatchRank | null => {
  const keys = [entry.normalizedName, ...entry.normalizedAliases];
  if (keys.includes(normalizedQuery)) return 1;
  if (keys.some((key) => key.startsWith(normalizedQuery))) return 2;
  if (keys.some((key) => key.includes(normalizedQuery))) return 3;
  if (normalizeDictionaryKey(entry.description).includes(normalizedQuery)) return 4;
  return null;
};

const SOURCE_PRIORITY: Record<DictionarySourceType, number> = { characters: 0, worldbuilding: 1 };

export async function searchDictionary(
  db: DbOrTx,
  ownerId: string,
  projectId: string,
  query: SearchDictionaryQuery,
): Promise<DictionarySearchResult> {
  const q = query.q === undefined || query.q === '' ? null : normalizeDictionaryKey(query.q);
  if (q !== null && query.cursor !== undefined) {
    throw invalidField('cursor', '커서는 검색어 없이 목록을 볼 때만 쓸 수 있습니다.');
  }
  const cursor = query.cursor === undefined ? undefined : decodeDictionaryCursor(query.cursor);
  if (cursor === null) throw invalidField('cursor', '커서 형식이 올바르지 않습니다.');

  const docs = await scoped(db, ownerId)
    .select({ type: documents.type, status: documents.status })
    .from(documents, eq(documents.projectId, projectId));
  if (docs.length === 0) throw new NotFoundError('PROJECT_NOT_FOUND');
  const staleOf = new Map(docs.map((doc) => [doc.type, doc.status === 'stale']));

  const filters: (SQL | undefined)[] = [eq(dictionaryEntries.projectId, projectId)];
  if (query.kind !== undefined) filters.push(eq(dictionaryEntries.kind, query.kind));
  if (query.role === 'other') {
    filters.push(eq(dictionaryEntries.kind, 'person'), sql`${dictionaryEntries.role} IS NULL`);
  } else if (query.role !== undefined) {
    filters.push(eq(dictionaryEntries.role, query.role));
  }
  if (q !== null) {
    // 후보: 이름·별칭 부분 일치 또는 설명(공백 제거·소문자) 부분 일치. 순위는 아래에서 매긴다.
    filters.push(
      or(
        sql`strpos(${dictionaryEntries.normalizedName}, ${q}) > 0`,
        sql`exists (select 1 from unnest(${dictionaryEntries.normalizedAliases}) as a(v) where strpos(a.v, ${q}) > 0)`,
        sql`strpos(regexp_replace(lower(${dictionaryEntries.description}), '\\s', '', 'g'), ${q}) > 0`,
      ),
    );
  } else if (cursor !== undefined) {
    filters.push(
      or(
        gt(sql`${dictionaryEntries.name} COLLATE "C"`, cursor.name),
        and(eq(dictionaryEntries.name, cursor.name), gt(dictionaryEntries.id, cursor.id)),
      ),
    );
  }

  const base = scoped(db, ownerId)
    .select({
      id: dictionaryEntries.id,
      name: dictionaryEntries.name,
      normalizedName: dictionaryEntries.normalizedName,
      aliases: dictionaryEntries.aliases,
      normalizedAliases: dictionaryEntries.normalizedAliases,
      kind: dictionaryEntries.kind,
      role: dictionaryEntries.role,
      description: dictionaryEntries.description,
      sourceDocumentType: dictionaryEntries.sourceDocumentType,
      sourceSection: dictionaryEntries.sourceSection,
      versionNo: documentVersions.versionNo,
    })
    .from(dictionaryEntries, ...filters)
    .innerJoin(
      documentVersions,
      ownedBy(
        documentVersions,
        ownerId,
        eq(documentVersions.id, dictionaryEntries.sourceVersionId),
      ),
    )
    .orderBy(asc(sql`${dictionaryEntries.name} COLLATE "C"`), asc(dictionaryEntries.id));
  const rows = await (q === null ? base.limit(query.limit + 1) : base);

  type Row = (typeof rows)[number];
  const toItem = (row: Row, matchRank: DictionaryMatchRank | null): DictionaryItem => ({
    id: row.id,
    name: row.name,
    aliases: row.aliases,
    kind: row.kind,
    role: row.role,
    description: row.description,
    matchRank,
    source: {
      docType: row.sourceDocumentType,
      versionNo: row.versionNo,
      section: row.sourceSection,
      stale: staleOf.get(row.sourceDocumentType) ?? false,
    },
  });

  if (q === null) {
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map((row) => toItem(row, null)),
      nextCursor:
        rows.length > query.limit && last !== undefined
          ? encodeDictionaryCursor({ name: last.name, id: last.id })
          : null,
      truncated: false,
    };
  }

  const ranked = rows.flatMap((row) => {
    const rank = dictionaryMatchRank(row, q);
    return rank === null ? [] : [{ row, rank }];
  });
  // 같은 순위 안에서는 ③ 출처 우선, 그다음 이름 가나다순(FR-161)
  ranked.sort(
    (a, b) =>
      a.rank - b.rank ||
      SOURCE_PRIORITY[a.row.sourceDocumentType as DictionarySourceType] -
        SOURCE_PRIORITY[b.row.sourceDocumentType as DictionarySourceType] ||
      compareCodePoints(a.row.name, b.row.name) ||
      compareCodePoints(a.row.id, b.row.id),
  );
  return {
    items: ranked.slice(0, query.limit).map(({ row, rank }) => toItem(row, rank)),
    nextCursor: null,
    truncated: ranked.length > query.limit,
  };
}

export const searchProjectDictionary = (
  ownerId: string,
  projectId: string,
  query: SearchDictionaryQuery,
): Promise<DictionarySearchResult> => searchDictionary(getDb(), ownerId, projectId, query);
