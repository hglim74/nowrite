// no-unscoped-select 회귀 테스트용 예제(14 9.3-3, NFR-409). 허용: Drizzle DB가 아닌 객체의 select·findMany(오탐 없음)
class Picker {
  select(): string[] {
    return [];
  }
}

const db = new Picker();
const store = { query: { projects: { findMany: (): string[] => [] } } };

export function pick() {
  return [...db.select(), ...store.query.projects.findMany()];
}
