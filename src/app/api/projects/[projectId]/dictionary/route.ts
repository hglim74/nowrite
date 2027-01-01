// D-13 GET /api/projects/{projectId}/dictionary(03 FR-161). 설정 사전 검색·목록. 08 3.3.
import { searchProjectDictionary } from '@/server/domain/document';
import {
  dictionaryParamsSchema,
  searchDictionaryQuerySchema,
} from '@/server/domain/document/schemas';
import { json, withRoute } from '@/server/http/route';

export const GET = withRoute(
  {
    route: '/api/projects/[projectId]/dictionary',
    params: dictionaryParamsSchema,
    query: searchDictionaryQuerySchema,
  },
  async ({ params, query, ownerId }) =>
    json(200, await searchProjectDictionary(ownerId, params.projectId, query)),
);
