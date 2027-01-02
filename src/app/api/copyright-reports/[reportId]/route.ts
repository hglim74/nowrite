// C-02 GET /api/copyright-reports/{reportId}(06 FR-470·FR-472·FR-480, 08 3.6). 다른 소유자·없는 보고서 404.
import { getCopyrightReportDetail } from '@/server/domain/copyright';
import { copyrightReportParamsSchema } from '@/server/domain/copyright/schemas';
import { json, withRoute } from '@/server/http/route';

export const GET = withRoute(
  { route: '/api/copyright-reports/[reportId]', params: copyrightReportParamsSchema },
  async ({ params, ownerId }) =>
    json(200, await getCopyrightReportDetail(ownerId, params.reportId)),
);
