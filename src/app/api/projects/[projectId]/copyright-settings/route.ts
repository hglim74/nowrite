// C-04 GET·C-05 PATCH /api/projects/{projectId}/copyright-settings(06 FR-442, 08 3.6, D-85). 보관 프로젝트도 GET은 200.
import { getCopyrightSettingsService } from '@/server/domain/copyright';
import { updateCopyrightSettingsBodySchema } from '@/server/domain/copyright/schemas';
import { projectParamsSchema } from '@/server/domain/project/schemas';
import { json, withRoute } from '@/server/http/route';

export const GET = withRoute(
  { route: '/api/projects/[projectId]/copyright-settings', params: projectParamsSchema },
  async ({ params, ownerId }) =>
    json(200, await getCopyrightSettingsService().getSettings(ownerId, params.projectId)),
);

export const PATCH = withRoute(
  {
    route: '/api/projects/[projectId]/copyright-settings',
    params: projectParamsSchema,
    body: updateCopyrightSettingsBodySchema,
  },
  async ({ params, body, ownerId }) =>
    json(200, await getCopyrightSettingsService().updateSettings(ownerId, params.projectId, body)),
);
