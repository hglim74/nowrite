// E-02 GET /api/projects/{projectId}/episodes/{n}(04 FR-202·FR-204, 08 3.4). 보관 프로젝트도 200.
// 없는 번호는 404 EPISODE_NOT_FOUND(AC-202-1).
import { getEpisodeEditor } from '@/server/domain/episode';
import { episodeParamsSchema, getEpisodeQuerySchema } from '@/server/domain/episode/schemas';
import { getProject } from '@/server/domain/project';
import { json, withRoute } from '@/server/http/route';

export const GET = withRoute(
  {
    route: '/api/projects/[projectId]/episodes/[episodeNumber]',
    params: episodeParamsSchema,
    query: getEpisodeQuerySchema,
  },
  async ({ params, query, ownerId }) => {
    const project = await getProject(ownerId, params.projectId);
    const data = await getEpisodeEditor(
      ownerId,
      {
        id: project.id,
        totalEpisodes: project.totalEpisodes,
        archived: project.archivedAt !== null,
      },
      params.episodeNumber,
      query,
    );
    return json(200, data);
  },
);
