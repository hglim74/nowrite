// J-02 GET /api/projects/{projectId}/jobs(08 3.7). created_at 내림차순 커서 목록.
import { json, withRoute } from '@/server/http/route';
import { listProjectJobs } from '@/server/jobs/queue';
import { listJobsQuerySchema, projectParamsSchema } from '@/server/jobs/schemas';

export const GET = withRoute(
  {
    route: '/api/projects/[projectId]/jobs',
    params: projectParamsSchema,
    query: listJobsQuerySchema,
  },
  async ({ params, query, ownerId }) =>
    json(200, await listProjectJobs(ownerId, params.projectId, query)),
);
