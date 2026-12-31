// no-unscoped-select 회귀 테스트용 예제(14 9.3-3, NFR-409). 위반: 관계형 쿼리 db.query.<table>.findMany()
import { getDb } from '@/db/client';

export async function listProjects() {
  const db = getDb();
  return db.query.projects.findMany();
}
