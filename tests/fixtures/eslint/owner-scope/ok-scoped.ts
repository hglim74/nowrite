// no-unscoped-select 회귀 테스트용 예제(14 9.3-3, NFR-409). 허용: 소유자 범위 헬퍼 경유
import { getDb } from '@/db/client';
import { findOwned, scoped } from '@/db/owner-scope';
import { projects } from '@/db/schema';

export async function listProjects(ownerId: string) {
  return scoped(getDb(), ownerId).select().from(projects);
}

export async function findProject(ownerId: string, id: string) {
  return findOwned(getDb(), ownerId, projects, id);
}
