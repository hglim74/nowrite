import { redirect } from 'next/navigation';

// `/`는 프로젝트 목록으로 보낸다(11 2.1). 무세션이면 `(app)` 레이아웃이 다시 `/login`으로 보낸다(D-636).
export default function Home() {
  redirect('/projects');
}
