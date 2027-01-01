import 'server-only';

// 고유명사 웹 검색 결과 캐시(06 FR-421 2단계, 07 5.23, D-86). 키는 (소유자, 공급자, normalizedName, 질의)이고
// expires_at이 지난 행은 없는 것으로 본다. 파생 캐시라 검사 트랜잭션 밖에서 바로 쓴다(검사가 실패해도 남아도 된다).
import { eq, gt, inArray, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';

import type { DbOrTx } from '@/db/client';
import { scoped } from '@/db/owner-scope';
import { properNounSearchCache } from '@/db/schema';
import type { WebSearchHit } from '@/db/schema/json-types';

export interface SearchCacheKey {
  normalizedName: string;
  query: string;
}

export const searchCacheKeyOf = ({ normalizedName, query }: SearchCacheKey): string =>
  `${normalizedName}\u0000${query}`;

const DAY_MS = 86_400_000;

// 만료 전 캐시 행 → 키별 결과. 같은 이름이 여러 질의로 있어도 키가 달라 섞이지 않는다.
export async function findCachedSearches(
  db: DbOrTx,
  ownerId: string,
  provider: string,
  keys: readonly SearchCacheKey[],
  now: Date,
): Promise<Map<string, WebSearchHit[]>> {
  const out = new Map<string, WebSearchHit[]>();
  const names = [...new Set(keys.map((k) => k.normalizedName))];
  if (names.length === 0) return out;
  const wanted = new Set(keys.map(searchCacheKeyOf));
  const rows = await scoped(db, ownerId)
    .select({
      normalizedName: properNounSearchCache.normalizedName,
      query: properNounSearchCache.query,
      results: properNounSearchCache.results,
    })
    .from(
      properNounSearchCache,
      eq(properNounSearchCache.provider, provider),
      inArray(properNounSearchCache.normalizedName, names),
      gt(properNounSearchCache.expiresAt, now),
    );
  for (const row of rows) {
    const key = searchCacheKeyOf(row);
    if (wanted.has(key)) out.set(key, row.results);
  }
  return out;
}

export interface SaveSearchCacheInput extends SearchCacheKey {
  ownerId: string;
  provider: string;
  results: WebSearchHit[];
  fetchedAt: Date;
  cacheDays: number;
}

// 같은 키가 있으면(만료 행 포함) 결과·시각을 새 값으로 바꾼다.
export async function saveSearchCache(db: DbOrTx, input: SaveSearchCacheInput): Promise<void> {
  const expiresAt = new Date(input.fetchedAt.getTime() + input.cacheDays * DAY_MS);
  await db
    .insert(properNounSearchCache)
    .values({
      id: uuidv7(),
      ownerId: input.ownerId,
      provider: input.provider,
      normalizedName: input.normalizedName,
      query: input.query,
      results: input.results,
      fetchedAt: input.fetchedAt,
      expiresAt,
      createdAt: input.fetchedAt,
    })
    .onConflictDoUpdate({
      target: [
        properNounSearchCache.ownerId,
        properNounSearchCache.provider,
        properNounSearchCache.normalizedName,
        properNounSearchCache.query,
      ],
      set: { results: sql`excluded.results`, fetchedAt: input.fetchedAt, expiresAt },
    });
}
