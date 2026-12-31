// 통합 테스트 시드 팩토리(14 2.5, T-111). 상태는 도메인 서비스를 통해서만 만든다(DB 상태 컬럼 직접 쓰기 금지).
// 도메인 빌더는 각 도메인 작업이 여기에 더한다(15 3.1 T-111). `seedProject`는 T-203.
import { getDb } from '@/db/client';
import { type AuthUser, SESSION_COOKIE_NAME } from '@/server/domain/auth';
import { createProjectService, type ProjectService } from '@/server/domain/project';
import {
  createProjectBodySchema,
  type CreateProjectBody,
  type CreateProjectInput,
} from '@/server/domain/project/schemas';
import type { PublishProjectEvent } from '@/server/events/publisher';
import type { QueuePort } from '@/server/jobs/queue';
import type { Clock } from '@/server/lib/clock';

import { installTestAuth, TEST_OWNER_PASSWORD, type TestAuth } from './auth';
import { FakeClock } from './fake-clock';
import { createMemoryLogger } from './memory-logger';

export interface SeedOwnerOptions {
  // 이미 설치한 테스트 인증을 쓴다. 없으면 새로 설치하고 결과의 auth로 돌려준다(호출자가 dispose).
  auth?: TestAuth;
  loginId?: string;
  password?: string;
}

export interface SeededOwner {
  auth: TestAuth;
  user: AuthUser;
  loginId: string;
  password: string;
  // 다음 요청의 Cookie 헤더 값(`nowrite_session=<token>`)
  cookie: string;
  token: string;
  expiresAt: Date;
}

// 소유자 1명 + 세션 쿠키(14 2.5). 계정은 CLI와 같은 createOwner, 세션은 로그인 서비스로 만든다.
export async function seedOwner({
  auth = installTestAuth(),
  loginId = 'owner',
  password = TEST_OWNER_PASSWORD,
}: SeedOwnerOptions = {}): Promise<SeededOwner> {
  const user = await auth.service.createOwner(loginId, password);
  const { token, expiresAt } = await auth.service.login({
    loginId,
    password,
    ip: '203.0.113.10',
    userAgent: 'vitest',
  });
  return {
    auth,
    user,
    loginId,
    password,
    cookie: `${SESSION_COOKIE_NAME}=${token}`,
    token,
    expiresAt,
  };
}

// BullMQ에 넣지 않고 등록 요청만 모으는 큐(14 2.4).
export function createMemoryQueue(): QueuePort & { added: { queue: string; jobId: string }[] } {
  const added: { queue: string; jobId: string }[] = [];
  return {
    added,
    add: (queue, _name, data) => {
      added.push({ queue, jobId: data.jobId });
      return Promise.resolve();
    },
    remove: () => Promise.resolve(),
    has: (_queue, jobId) => Promise.resolve(added.some((item) => item.jobId === jobId)),
    close: () => Promise.resolve(),
  };
}

// 테스트용 프로젝트 서비스. 저작권 기준값은 env 기본값(20·50자)과 같다(07 5.3).
export function createTestProjectService(
  clock: Clock = new FakeClock(),
  queue: QueuePort = createMemoryQueue(),
  publish: PublishProjectEvent = () => Promise.resolve(),
): ProjectService {
  return createProjectService({
    db: getDb(),
    queue,
    clock,
    logger: createMemoryLogger().logger,
    publish,
    copyrightTextWarnChars: 20,
    copyrightTextBlockChars: 50,
  });
}

export interface SeedProjectOptions {
  ownerId: string;
  // 기본 입력(장르 fantasy, 키워드 1개)에 덮어쓸 P-01 본문 필드
  input?: Partial<CreateProjectInput>;
  service?: ProjectService;
}

export interface SeededProject {
  projectId: string;
  inputFilterJobId: string;
  body: CreateProjectBody;
}

// 프로젝트 1개 + 문서 6행(draft) + 회차 N행(pending) + input_filter 작업(queued). P-01과 같은 서비스 경로다(03 FR-103).
export async function seedProject({
  ownerId,
  input = {},
  service = createTestProjectService(),
}: SeedProjectOptions): Promise<SeededProject> {
  const body = createProjectBodySchema.parse({
    genreTemplate: 'fantasy',
    keywords: ['회귀'],
    ...input,
  });
  const { projectId, inputFilterJobId } = await service.createProject(ownerId, body);
  return { projectId, inputFilterJobId, body };
}
