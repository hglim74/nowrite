// J-01 GET /api/jobs/{jobId}(08 3.7).
import { json, withRoute } from '@/server/http/route';
import { getJob } from '@/server/jobs/queue';
import { jobParamsSchema } from '@/server/jobs/schemas';

export const GET = withRoute(
  { route: '/api/jobs/[jobId]', params: jobParamsSchema },
  async ({ params, ownerId }) => json(200, { job: await getJob(ownerId, params.jobId) }),
);
