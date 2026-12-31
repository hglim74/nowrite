// P-03 GET /api/projects/{projectId}(FR-105), P-04 PATCH(FR-106·107). 08 3.2. 보관 프로젝트도 GET은 200.
import { applyProjectSettingsChanged } from '@/server/domain/document';
import { updateProject } from '@/server/domain/project';
import { projectParamsSchema, updateProjectBodySchema } from '@/server/domain/project/schemas';
import { json, withRoute } from '@/server/http/route';

import { loadProjectView } from '../_lib/project-view';

export const GET = withRoute(
  { route: '/api/projects/[projectId]', params: projectParamsSchema },
  async ({ params, ownerId }) =>
    json(200, { project: await loadProjectView(ownerId, params.projectId) }),
);

// TD-14는 document 모듈의 구현을 훅으로 넘긴다(01 3.3, D-711).
export const PATCH = withRoute(
  {
    route: '/api/projects/[projectId]',
    params: projectParamsSchema,
    body: updateProjectBodySchema,
  },
  async ({ params, body, ownerId }) => {
    const result = await updateProject(
      ownerId,
      params.projectId,
      body,
      applyProjectSettingsChanged,
    );
    const project = await loadProjectView(ownerId, params.projectId);
    return json(200, { project, ...result });
  },
);
