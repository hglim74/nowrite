// P-09 PUT /api/projects/{projectId}/input-filter/dismissal(06 FR-412, 08 3.2, D-156·D-241).
import { dismissInputFilter } from '@/server/domain/project';
import {
  inputFilterDismissalBodySchema,
  projectParamsSchema,
} from '@/server/domain/project/schemas';
import { json, withRoute } from '@/server/http/route';

import { loadProjectView } from '../../../_lib/project-view';

export const PUT = withRoute(
  {
    route: '/api/projects/[projectId]/input-filter/dismissal',
    params: projectParamsSchema,
    body: inputFilterDismissalBodySchema,
  },
  async ({ params, body, ownerId }) => {
    await dismissInputFilter(ownerId, params.projectId, body.reportId);
    return json(200, { project: await loadProjectView(ownerId, params.projectId) });
  },
);
