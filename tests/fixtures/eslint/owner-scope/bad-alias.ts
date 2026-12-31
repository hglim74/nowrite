// no-unscoped-select 회귀 테스트용 예제(14 9.3-3, NFR-409). 위반: db·tx가 아닌 이름의 수신 객체(타입으로 판정)
import { getDb } from '@/db/client';
import { projects } from '@/db/schema';

export async function listProjects() {
  const d = getDb();
  return d.select().from(projects);
}
