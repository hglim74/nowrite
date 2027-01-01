// D-02 GET /api/projects/{projectId}/documents/{docType}(03 FR-152, 11 5.4). 08 3.3. 보관 프로젝트도 200.
// 프로젝트 행 필드(설정 리비전·보관)는 project, 에디터 데이터는 document가 만든다(D-708과 같은 분리).
import { getDocumentEditor } from '@/server/domain/document';
import { documentParamsSchema } from '@/server/domain/document/schemas';
import { getProject } from '@/server/domain/project';
import { json, withRoute } from '@/server/http/route';

export const GET = withRoute(
  { route: '/api/projects/[projectId]/documents/[docType]', params: documentParamsSchema },
  async ({ params, ownerId }) => {
    const project = await getProject(ownerId, params.projectId);
    const document = await getDocumentEditor(
      ownerId,
      { id: project.id, settingsRev: project.settingsRev, archived: project.archivedAt !== null },
      params.docType,
    );
    return json(200, { document });
  },
);
