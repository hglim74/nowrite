// 쿼리 키 팩토리(11 10.2). 접두 일치 무효화가 되도록 상위 키 뒤에 붙인다. 키는 각 화면 작업이 더한다.
export const queryKeys = {
  projects: (params: { archived: boolean }) => ['projects', params] as const,
  projectsAll: () => ['projects'] as const,
  project: (projectId: string) => ['project', projectId] as const,
  document: (projectId: string, docType: string) => ['document', projectId, docType] as const,
  jobs: (projectId: string) => ['jobs', projectId] as const,
  health: () => ['health'] as const,
};
