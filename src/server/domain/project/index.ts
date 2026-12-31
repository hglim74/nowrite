import 'server-only';

// project 도메인 공개 API(01 3.3 no-cross-module-internals). 도메인 밖에서는 이 파일과 schemas.ts로만 import한다.
import type { CreateProjectBody, ListProjectsQuery } from './schemas';
import { getProjectService } from './service';

export { registerInputFilterJob, type InputFilterTarget } from './input-filter';
export {
  createProjectService,
  defaultProjectTitle,
  getProjectService,
  kstDate,
  kstMonthStart,
  projectInputHash,
  type CreatedProject,
  type ProjectCard,
  type ProjectCore,
  type ProjectList,
  type ProjectService,
  type ProjectServiceDeps,
} from './service';

// 기본 인스턴스에 위임하는 함수. 라우트가 쓴다.
export const createProject = (ownerId: string, body: CreateProjectBody) =>
  getProjectService().createProject(ownerId, body);
export const listProjects = (ownerId: string, query: ListProjectsQuery) =>
  getProjectService().listProjects(ownerId, query);
export const getProject = (ownerId: string, projectId: string) =>
  getProjectService().getProject(ownerId, projectId);
