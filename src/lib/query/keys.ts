// 쿼리 키 팩토리(11 10.2). 접두 일치 무효화가 되도록 상위 키 뒤에 붙인다. 키는 각 화면 작업이 더한다.
export const queryKeys = {
  projects: (params: { archived: boolean }) => ['projects', params] as const,
  projectsAll: () => ['projects'] as const,
  project: (projectId: string) => ['project', projectId] as const,
  document: (projectId: string, docType: string) => ['document', projectId, docType] as const,
  // SSE `entity.updated(document|document_version)`가 무효화하는 키(08 5.6)
  documentVersions: (projectId: string, docType: string) =>
    ['document-versions', projectId, docType] as const,
  // 문서 키 접두라 문서 무효화 때 함께 다시 읽는다.
  documentApprovals: (projectId: string, docType: string) =>
    ['document', projectId, docType, 'approvals'] as const,
  jobs: (projectId: string) => ['jobs', projectId] as const,
  // C-01. SSE `job.succeeded(copyright_check)`가 `['copyright-reports', pid]` 접두로 무효화한다(08 5.6).
  copyrightReports: (projectId: string, filter: string) =>
    ['copyright-reports', projectId, filter] as const,
  // C-02. 보고서는 append-only라 한 번 읽으면 바뀌지 않는다(06 FR-471).
  copyrightReport: (reportId: string) => ['copyright-report', reportId] as const,
  health: () => ['health'] as const,
  // P-07(projectId = null)·P-08 미리보기. 같은 텍스트는 같은 결과(L1, 저장 없음)라 키에 텍스트를 넣는다.
  inputFilterPreview: (projectId: string | null, text: string) =>
    ['input-filter-preview', projectId, text] as const,
};
