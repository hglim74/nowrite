import 'server-only';

// J10 `text_index` 회차 소스(09 1.11, 06 FR-440). 확정본(locked_version_id)만 코퍼스에 들어간다.
// TE-17 확정 작업(T-407)이 등록하고, 색인 계산·저장은 핸들러와 copyright 모듈이 한다.
import { eq } from 'drizzle-orm';

import type { DbOrTx } from '@/db/client';
import { ownedBy, scoped } from '@/db/owner-scope';
import { episodes, episodeVersions } from '@/db/schema';

export interface EpisodeTextSource {
  projectId: string;
  episodeId: string;
  versionId: string;
  // segments.join("\n\n")(D-97)
  body: string;
  // 확정본이 아니거나 폐기된 회차다. 코퍼스에 넣지 않는다(06 FR-440 `discarded` 제외).
  superseded: boolean;
}

// 버전이 그 회차의 것이 아니거나 없으면 null이다.
export async function loadEpisodeTextSource(
  db: DbOrTx,
  ownerId: string,
  { sourceId, versionId }: { sourceId: string; versionId: string },
): Promise<EpisodeTextSource | null> {
  const [row] = await scoped(db, ownerId)
    .select({
      projectId: episodes.projectId,
      status: episodes.status,
      lockedVersionId: episodes.lockedVersionId,
      body: episodeVersions.body,
    })
    .from(episodes, eq(episodes.id, sourceId))
    .innerJoin(
      episodeVersions,
      ownedBy(
        episodeVersions,
        ownerId,
        eq(episodeVersions.id, versionId),
        eq(episodeVersions.episodeId, episodes.id),
      ),
    );
  if (row === undefined) return null;
  return {
    projectId: row.projectId,
    episodeId: sourceId,
    versionId,
    body: row.body,
    superseded: row.status === 'discarded' || row.lockedVersionId !== versionId,
  };
}
