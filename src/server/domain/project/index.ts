import 'server-only';

// project 도메인 공개 API(01 3.3 no-cross-module-internals). 도메인 밖에서는 이 파일과 schemas.ts로만 import한다.
import type { CreateProjectBody, ListProjectsQuery, UpdateProjectBody } from './schemas';
import { getProjectService, type ProjectSettingsChangedHook } from './service';

export { registerInputFilterJob, type InputFilterTarget } from './input-filter';
export { lockProjectForChange, setProjectCopyrightChars, touchProject } from './lock';
export type { ProjectRow } from './repository';
export {
  createProjectService,
  defaultProjectTitle,
  diffProjectSettings,
  getProjectService,
  kstDate,
  kstMonthStart,
  projectInputHash,
  TOTAL_EPISODES_CHANGE_MESSAGE,
  type CreatedProject,
  type EpisodeRows,
  type ProjectCard,
  type ProjectCore,
  type ProjectList,
  type ProjectService,
  type ProjectServiceDeps,
  type ProjectSettingsChangedHook,
  type SettingsChangeTarget,
  type StaledDocument,
  type UpdatedProject,
} from './service';

// 기본 인스턴스에 위임하는 함수. 라우트가 쓴다.
export const createProject = (ownerId: string, body: CreateProjectBody) =>
  getProjectService().createProject(ownerId, body);
export const listProjects = (ownerId: string, query: ListProjectsQuery) =>
  getProjectService().listProjects(ownerId, query);
export const getProject = (ownerId: string, projectId: string) =>
  getProjectService().getProject(ownerId, projectId);
export const updateProject = (
  ownerId: string,
  projectId: string,
  body: UpdateProjectBody,
  onSettingsChanged: ProjectSettingsChangedHook,
) => getProjectService().updateProject(ownerId, projectId, body, onSettingsChanged);
export const archiveProject = (ownerId: string, projectId: string) =>
  getProjectService().archiveProject(ownerId, projectId);
export const unarchiveProject = (ownerId: string, projectId: string) =>
  getProjectService().unarchiveProject(ownerId, projectId);
export const dismissInputFilter = (ownerId: string, projectId: string, reportId: string) =>
  getProjectService().dismissInputFilter(ownerId, projectId, reportId);
