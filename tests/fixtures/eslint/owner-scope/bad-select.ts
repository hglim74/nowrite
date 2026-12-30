// no-unscoped-select 회귀 테스트용 예제(14 9.3-3, NFR-409). 위반: db.select()
import { getDb } from '@/db/client';
import { projects } from '@/db/schema';

export async function listProjects() {
  const db = getDb();
  return db.select().from(projects);
}
