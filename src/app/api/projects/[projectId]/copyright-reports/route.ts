// C-01 GET /api/projects/{projectId}/copyright-reports(06 FR-472 이전 검사 보기·FR-480, 08 3.6). 최신순 키셋 페이지.
// 판정·기간·승인 필터는 T-601이 더한다(D-746).
import { listCopyrightReports } from '@/server/domain/copyright';
import { listCopyrightReportsQuerySchema } from '@/server/domain/copyright/schemas';
import { projectParamsSchema } from '@/server/domain/project/schemas';
import { json, withRoute } from '@/server/http/route';

export const GET = withRoute(
  {
    route: '/api/projects/[projectId]/copyright-reports',
    params: projectParamsSchema,
    query: listCopyrightReportsQuerySchema,
  },
  async ({ params, query, ownerId }) =>
    json(200, await listCopyrightReports(ownerId, params.projectId, query)),
);
