// P-06 POST /api/projects/{projectId}/unarchive(FR-108). 08 3.2. 본문 없음. 보관 확인(1.4 순서 2)을 하지 않는다.
import { unarchiveProject } from '@/server/domain/project';
import { projectParamsSchema } from '@/server/domain/project/schemas';
import { json, withRoute } from '@/server/http/route';

import { loadProjectView } from '../../_lib/project-view';

export const POST = withRoute(
  { route: '/api/projects/[projectId]/unarchive', params: projectParamsSchema },
  async ({ params, ownerId }) => {
    const { changed } = await unarchiveProject(ownerId, params.projectId);
    return json(200, { project: await loadProjectView(ownerId, params.projectId), changed });
  },
);
