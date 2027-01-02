import 'server-only';

// 떡밥 현황 파생 값(04 FR-261). DB를 모르는 순수 함수다. 예정 회차는 현재 ④ 승인본, 실제 처리 상태는
// `StoryState`에서 읽는다(D-67). 회차 목록 요약의 "떡밥 지연 n건"(08 E-01 `overdueForeshadowingCount`)과
// 상태 기록 뷰어(T-408)·회차 조정 미회수 목록이 같은 규칙을 쓴다.
import type { StoryForeshadowing } from '@/db/schema/json-types';

export type ForeshadowingStatus =
  'resolved' | 'overdue_resolve' | 'overdue_plant' | 'planted' | 'planned' | 'orphaned';

// ④ `떡밥 목록` 행(ArcStructureParsed.foreshadowing). "미회수"는 resolveEpisode = null.
export interface PlannedForeshadowing {
  id: string;
  plantEpisode: number;
  resolveEpisode: number | null;
}

// 위에서부터 첫 번째로 맞는 것(04 FR-261 표). `orphaned`는 ④에 없는 ID라 여기서는 나오지 않는다.
export const foreshadowingStatusOf = (
  planned: PlannedForeshadowing,
  story: Pick<StoryForeshadowing, 'status'> | undefined,
  asOfEpisode: number,
): Exclude<ForeshadowingStatus, 'orphaned'> => {
  const status = story?.status ?? 'planned';
  if (status === 'resolved') return 'resolved';
  if (planned.resolveEpisode !== null && planned.resolveEpisode <= asOfEpisode) {
    return 'overdue_resolve';
  }
  if (status === 'planned' && planned.plantEpisode <= asOfEpisode) return 'overdue_plant';
  return status === 'planted' ? 'planted' : 'planned';
};

// 지연(`overdue_*`) 수. ④ 승인본이 없으면 0이다.
export const countOverdueForeshadowing = (
  planned: readonly PlannedForeshadowing[],
  story: readonly StoryForeshadowing[],
  asOfEpisode: number,
): number => {
  const byId = new Map(story.map((item) => [item.id, item]));
  return planned.filter((item) => {
    const status = foreshadowingStatusOf(item, byId.get(item.id), asOfEpisode);
    return status === 'overdue_resolve' || status === 'overdue_plant';
  }).length;
};
