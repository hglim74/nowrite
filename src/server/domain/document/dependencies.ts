import 'server-only';

// 기획 문서 의존 그래프(02 3.1, 07 7.1, D-93). 그래프의 단일 원천이고 DB에 저장하지 않는다.
// 하위 목록(직접·전이적)은 하드코딩하지 않고 직접 의존 맵에서 계산한다(02 3.1).
import {
  DOCUMENT_TYPES,
  type DocumentStatus,
  type DocumentType,
  type EpisodeStatus,
  type StaleReason,
} from '@/db/schema/enums';
import type { DocumentBasis } from '@/db/schema/json-types';

export type DocumentGraph = Readonly<Record<DocumentType, readonly DocumentType[]>>;

// 02 3.1 표·03 FR-120 표와 1:1(tests/unit/document/dependencies.test.ts가 명세 표와 대조한다).
export const DIRECT_DEPENDENCIES: DocumentGraph = {
  project_brief: [], // + 프로젝트 설정(basis.project_settings_rev)
  worldbuilding: ['project_brief'],
  characters: ['project_brief', 'worldbuilding'],
  arc_structure: ['project_brief', 'worldbuilding', 'characters'],
  episode_outline: ['arc_structure'],
  style_guide: ['project_brief', 'characters'],
};

// EC-DOC-04: 순환이 있으면 정렬할 수 없다. `cycle`은 정렬 뒤에도 진입 차수가 남은 type이다.
export class DependencyCycleError extends Error {
  override readonly name = 'DependencyCycleError';
  readonly cycle: DocumentType[];

  constructor(cycle: DocumentType[]) {
    super(`[document] 의존 그래프에 순환이 있음: ${cycle.join(', ')}`);
    this.cycle = cycle;
  }
}

// 그래프 형식 오류(없는 type 참조)는 순환과 다른 프로그래머 오류라 일반 Error로 던진다(D-616).
const assertKnownTypes = (graph: DocumentGraph): void => {
  for (const type of DOCUMENT_TYPES) {
    for (const dep of graph[type]) {
      if (!DOCUMENT_TYPES.includes(dep)) {
        throw new Error(`[document] ${type}이(가) 알 수 없는 문서 type을 가리킴: ${dep}`);
      }
    }
  }
};

// Kahn 알고리즘. 진입 가능한 후보가 여럿이면 DOCUMENT_TYPES 순서로 골라 결과를 결정적으로 만든다(D-616).
export const topologicalOrder = (graph: DocumentGraph = DIRECT_DEPENDENCIES): DocumentType[] => {
  assertKnownTypes(graph);
  const remaining = new Map<DocumentType, number>(
    DOCUMENT_TYPES.map((type) => [type, new Set(graph[type]).size]),
  );
  const order: DocumentType[] = [];
  for (;;) {
    const next = DOCUMENT_TYPES.find((type) => remaining.get(type) === 0);
    if (next === undefined) break;
    remaining.delete(next);
    order.push(next);
    for (const [type, count] of remaining) {
      if (graph[type].includes(next)) remaining.set(type, count - 1);
    }
  }
  if (remaining.size > 0) throw new DependencyCycleError([...remaining.keys()]);
  return order;
};

export const DOCUMENT_TOPOLOGICAL_ORDER: readonly DocumentType[] = topologicalOrder();

// 프로세스 시작 검사용(EC-DOC-04, D-616). 순환이면 던지고, 정상이면 위상 순서를 돌려준다.
export const assertDocumentGraph = (graph: DocumentGraph = DIRECT_DEPENDENCIES): DocumentType[] =>
  topologicalOrder(graph);

const sortTopologically = (
  types: ReadonlySet<DocumentType>,
  graph: DocumentGraph,
): DocumentType[] => {
  const order =
    graph === DIRECT_DEPENDENCIES ? DOCUMENT_TOPOLOGICAL_ORDER : topologicalOrder(graph);
  return order.filter((type) => types.has(type));
};

export const directDependents = (
  type: DocumentType,
  graph: DocumentGraph = DIRECT_DEPENDENCIES,
): DocumentType[] =>
  sortTopologically(new Set(DOCUMENT_TYPES.filter((t) => graph[t].includes(type))), graph);

// 직접 의존 맵의 역방향 BFS. 결과는 위상 순서다.
export const transitiveDependents = (
  type: DocumentType,
  graph: DocumentGraph = DIRECT_DEPENDENCIES,
): DocumentType[] => {
  const found = new Set<DocumentType>();
  const queue: DocumentType[] = [type];
  for (let current = queue.shift(); current !== undefined; current = queue.shift()) {
    for (const dependent of DOCUMENT_TYPES) {
      if (!found.has(dependent) && graph[dependent].includes(current)) {
        found.add(dependent);
        queue.push(dependent);
      }
    }
  }
  return sortTopologically(found, graph);
};

// 프로젝트 안 6종 문서의 상태 요약. state-machine의 `DocumentGuardContext.documents`와 같은 타입이다.
export type DocumentStatusMap = Readonly<
  Record<DocumentType, { status: DocumentStatus; approvedVersionId: string | null }>
>;

// G-DEPS(02 1.4, FR-120): 직접 의존 중 `approved`가 아닌 type(위상 순서). ①은 의존이 없어 항상 빈 배열.
export const unapprovedDependencies = (
  type: DocumentType,
  documents: DocumentStatusMap,
): DocumentType[] =>
  sortTopologically(
    new Set(DIRECT_DEPENDENCIES[type].filter((dep) => documents[dep].status !== 'approved')),
    DIRECT_DEPENDENCIES,
  );

const isSettingsBasis = (basis: DocumentBasis): basis is { project_settings_rev: number } =>
  'project_settings_rev' in basis;

// G-BASIS(02 1.4·2.4): ②~⑥은 직접 의존 각각의 basis 값이 현재 승인 버전과 같아야 하고(null·누락은 거짓),
// ①은 basis.project_settings_rev가 현재 설정 리비전과 같아야 한다. basis가 없으면 거짓.
export const isBasisCurrent = (
  type: DocumentType,
  basis: DocumentBasis | null,
  documents: DocumentStatusMap,
  projectSettingsRev: number,
): boolean => {
  if (basis === null) return false;
  const deps = DIRECT_DEPENDENCIES[type];
  if (deps.length === 0) {
    return isSettingsBasis(basis) && basis.project_settings_rev === projectSettingsRev;
  }
  if (isSettingsBasis(basis)) return false;
  return deps.every((dep) => {
    const approved = documents[dep].approvedVersionId;
    return approved !== null && basis[dep] === approved;
  });
};

// G-BASIS 실패 details.outdated(08 3.3 D-10). ②~⑥은 basis 값이 현재 승인 버전과 다른 직접 의존마다
// `{ type, basisVersionId, currentApprovedVersionId }`, ①은 설정 리비전 한 행 `{ type, basisSettingsRev,
// currentSettingsRev }`(D-724).
export type OutdatedBasisEntry =
  | { type: DocumentType; basisVersionId: string | null; currentApprovedVersionId: string | null }
  | { type: 'project_brief'; basisSettingsRev: number | null; currentSettingsRev: number };

export const outdatedBasis = (
  type: DocumentType,
  basis: DocumentBasis | null,
  documents: DocumentStatusMap,
  projectSettingsRev: number,
): OutdatedBasisEntry[] => {
  const deps = DIRECT_DEPENDENCIES[type];
  if (deps.length === 0) {
    const basisSettingsRev =
      basis !== null && isSettingsBasis(basis) ? basis.project_settings_rev : null;
    return basisSettingsRev === projectSettingsRev
      ? []
      : [{ type: 'project_brief', basisSettingsRev, currentSettingsRev: projectSettingsRev }];
  }
  const recorded = basis === null || isSettingsBasis(basis) ? {} : basis;
  return deps.flatMap((dep) => {
    const currentApprovedVersionId = documents[dep].approvedVersionId;
    const basisVersionId = recorded[dep] ?? null;
    return currentApprovedVersionId !== null && basisVersionId === currentApprovedVersionId
      ? []
      : [{ type: dep, basisVersionId, currentApprovedVersionId }];
  });
};

// TD-01 payload·TD-06/07 basis 갱신 값(02 2.4). 승인 버전이 없는 의존은 넣지 않는다(G-DEPS가 먼저 막는다).
export const currentBasis = (
  type: DocumentType,
  documents: DocumentStatusMap,
  projectSettingsRev: number,
): DocumentBasis => {
  const deps = DIRECT_DEPENDENCIES[type];
  if (deps.length === 0) return { project_settings_rev: projectSettingsRev };
  const basis: Partial<Record<DocumentType, string>> = {};
  for (const dep of deps) {
    const approved = documents[dep].approvedVersionId;
    if (approved !== null) basis[dep] = approved;
  }
  return basis;
};

// TD-07 가드(D-35, FR-142): 회차 조정(plan_revision)으로 생긴 stale은 재확인할 수 없고 재생성해야 한다.
export const canReconfirm = (staleReason: StaleReason): boolean => staleReason !== 'plan_revision';

// stale 전파 대상(02 3.2, D-34, D-615). `transition`은 TD-13으로 `stale`, `update_source`는 이미 `stale`인
// 문서의 `stale_source`만 갱신한다.
export interface StaleTarget {
  type: DocumentType;
  action: 'transition' | 'update_source';
}

// 02 3.2-1: 직전 승인 해시가 있고(첫 승인 아님) 새 해시와 다를 때만 전파한다.
export const shouldPropagateStale = (previousHash: string | null, nextHash: string): boolean =>
  previousHash !== null && previousHash !== nextHash;

// 02 3.2-2·3: source의 전이적 하위 중 `approved` → transition, `stale` → update_source.
// 비승인 하위(draft·copyright_check·in_review·blocked)는 제외하고 승인 가드가 막는다(D-34). 위상 순서.
export const computeStaleTargets = (
  source: DocumentType,
  documents: DocumentStatusMap,
  hashes: { previousHash: string | null; nextHash: string },
): StaleTarget[] => {
  if (!shouldPropagateStale(hashes.previousHash, hashes.nextHash)) return [];
  const targets: StaleTarget[] = [];
  for (const type of transitiveDependents(source)) {
    const { status } = documents[type];
    if (status === 'approved') targets.push({ type, action: 'transition' });
    else if (status === 'stale') targets.push({ type, action: 'update_source' });
  }
  return targets;
};

// 프로젝트 설정 변경(D-42, D-614). `ideaMemo` 변경도 같은 이벤트로 이 함수를 쓴다(D-48).
// 승인된 ①만 TD-14 대상이고, 하위 문서는 ① 재승인 때 전파한다.
export const computeSettingsChangeTargets = (documents: DocumentStatusMap): DocumentType[] =>
  documents.project_brief.status === 'approved' ? ['project_brief'] : [];

// 문서 새 내용 승인 시 TE-18로 `beats_draft`로 되돌릴 진행 중 회차 상태(02 3.2-5, D-40, D-615).
export const EPISODE_STATUSES_RESET_ON_DOCUMENT_CHANGE = [
  'beats_approved',
  'in_review',
  'editing',
  'blocked',
] as const satisfies readonly EpisodeStatus[];

const RESET_STATUSES: ReadonlySet<EpisodeStatus> = new Set(
  EPISODE_STATUSES_RESET_ON_DOCUMENT_CHANGE,
);

export const selectEpisodesToReset = <T extends { status: EpisodeStatus }>(
  episodes: readonly T[],
): T[] => episodes.filter((episode) => RESET_STATUSES.has(episode.status));
