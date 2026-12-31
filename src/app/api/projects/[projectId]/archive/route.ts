// P-05 POST /api/projects/{projectId}/archive(FR-108, D-51). 08 3.2. 본문 없음.
import { archiveProject } from '@/server/domain/project';
import { projectParamsSchema } from '@/server/domain/project/schemas';
import { json, withRoute } from '@/server/http/route';

import { loadProjectView } from '../../_lib/project-view';

export const POST = withRoute(
  { route: '/api/projects/[projectId]/archive', params: projectParamsSchema },
  async ({ params, ownerId }) => {
    const { changed } = await archiveProject(ownerId, params.projectId);
    return json(200, { project: await loadProjectView(ownerId, params.projectId), changed });
  },
);
