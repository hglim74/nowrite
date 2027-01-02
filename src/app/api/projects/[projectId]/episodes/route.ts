// E-01 GET /api/projects/{projectId}/episodes(04 FR-201, 08 3.4). 페이지 번호 방식 50행(D-111).
// 회차 행·요약은 episode, 상태 기록 배너·진행 중 조정은 project가 만든다(D-708과 같은 분리).
import { getEpisodeList } from '@/server/domain/episode';
import { episodesParamsSchema, listEpisodesQuerySchema } from '@/server/domain/episode/schemas';
import { getProject } from '@/server/domain/project';
import { json, withRoute } from '@/server/http/route';

export const GET = withRoute(
  {
    route: '/api/projects/[projectId]/episodes',
    params: episodesParamsSchema,
    query: listEpisodesQuerySchema,
  },
  async ({ params, query, ownerId }) => {
    const project = await getProject(ownerId, params.projectId);
    const list = await getEpisodeList(
      ownerId,
      {
        id: project.id,
        totalEpisodes: project.totalEpisodes,
        archived: project.archivedAt !== null,
      },
      query,
    );
    return json(200, {
      ...list,
      summary: {
        ...list.summary,
        storyState: project.storyState,
        activePlanRevision: project.activePlanRevision,
      },
    });
  },
);
