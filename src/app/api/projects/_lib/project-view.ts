// 08 3.2 `Project` 응답 조립(P-01·P-03·P-04 공통). 프로젝트 행 필드는 project, 문서 6종 요약·집필 게이트는
// document가 만든다. 01 3.3에서 project는 document를 import할 수 없어 표현 레이어에서 합친다(D-708).
import { getDocumentBoard } from '@/server/domain/document';
import { getProject } from '@/server/domain/project';

export async function loadProjectView(ownerId: string, projectId: string) {
  const core = await getProject(ownerId, projectId);
  const { documents, writingGate } = await getDocumentBoard(ownerId, {
    id: core.id,
    settingsRev: core.settingsRev,
  });
  return { ...core, writingGate, documents };
}

export type ProjectView = Awaited<ReturnType<typeof loadProjectView>>;
