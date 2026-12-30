// no-unscoped-select 회귀 테스트용 예제(14 9.3-3, NFR-409). 위반: 트랜잭션의 tx.selectDistinct()
import { getDb } from '@/db/client';
import { projects } from '@/db/schema';

export async function listProjectTitles() {
  return getDb().transaction(async (tx) =>
    tx.selectDistinct({ title: projects.title }).from(projects),
  );
}
