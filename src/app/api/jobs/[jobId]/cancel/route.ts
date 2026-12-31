// J-03 POST /api/jobs/{jobId}/cancel(08 3.7). 본문 없음. 최종 결과는 SSE job.failed(status = canceled)로 온다.
import { json, withRoute } from '@/server/http/route';
import { cancelJob } from '@/server/jobs/queue';
import { jobParamsSchema } from '@/server/jobs/schemas';

export const POST = withRoute(
  { route: '/api/jobs/[jobId]/cancel', params: jobParamsSchema },
  async ({ params, ownerId }) => json(202, { job: await cancelJob(ownerId, params.jobId) }),
);
