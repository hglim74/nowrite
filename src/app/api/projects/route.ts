// P-01 POST /api/projects(FR-101~103), P-02 GET /api/projects(FR-104). 08 3.2.
import { json, withRoute } from '@/server/http/route';
import { createProject, listProjects } from '@/server/domain/project';
import { createProjectBodySchema, listProjectsQuerySchema } from '@/server/domain/project/schemas';

import { loadProjectView } from './_lib/project-view';

export const POST = withRoute(
  { route: '/api/projects', body: createProjectBodySchema },
  async ({ body, ownerId }) => {
    const { projectId, inputFilterJobId } = await createProject(ownerId, body);
    const project = await loadProjectView(ownerId, projectId);
    return json(
      201,
      { project, inputFilterJobId },
      { headers: { Location: `/api/projects/${projectId}` } },
    );
  },
);

export const GET = withRoute(
  { route: '/api/projects', query: listProjectsQuerySchema },
  async ({ query, ownerId }) => json(200, await listProjects(ownerId, query)),
);
