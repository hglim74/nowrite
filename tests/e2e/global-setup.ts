// E2E globalSetup(14 7.1, D-306). webServer가 뜬 뒤 테스트 전에 1회 돈다.
// 서버는 DB에 지연 연결하므로(D-302) 이 시점에 템플릿을 다시 만들고 `nowrite_e2e`를 복제해도 끊길 연결이 없다.
import { cloneDatabase, prepareTemplate } from '../helpers/integration-global';

export default async function globalSetup(): Promise<void> {
  await prepareTemplate();
  await cloneDatabase('nowrite_e2e');
}
