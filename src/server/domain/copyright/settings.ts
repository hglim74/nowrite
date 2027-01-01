import 'server-only';

// 저작권 검사 기준값 조회·변경(06 FR-442, 08 C-04·C-05, D-85). 변경마다 copyright_settings_history에 1행을 남기고,
// settings_rev·문서 상태·기존 보고서는 건드리지 않는다. 다음에 등록되는 검사부터 새 값을 쓴다(FR-402 settingsSnapshot).
import { desc, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';

import { type Db, getDb } from '@/db/client';
import { getOwnedOrThrow, scoped } from '@/db/owner-scope';
import { copyrightSettingsHistory, projects } from '@/db/schema';
import { env } from '@/server/config/env';
import { lockProjectForChange, setProjectCopyrightChars } from '@/server/domain/project';
import { type Clock, systemClock } from '@/server/lib/clock';

import type { CopyrightTextSettings, UpdateCopyrightSettingsBody } from './schemas';

export interface CopyrightSettingsHistoryEntry {
  id: string;
  before: CopyrightTextSettings;
  after: CopyrightTextSettings;
  changedAt: string;
}

// 08 C-04 응답
export interface CopyrightSettingsView {
  settings: CopyrightTextSettings;
  defaults: CopyrightTextSettings;
  history: CopyrightSettingsHistoryEntry[];
}

// 08 C-05 응답. 값이 같으면 이력 없이 changed=false(08 1.5 D-53)
export interface UpdatedCopyrightSettings {
  settings: CopyrightTextSettings;
  historyEntry: CopyrightSettingsHistoryEntry | null;
  changed: boolean;
}

export interface CopyrightSettingsServiceDeps {
  db: Db;
  clock: Clock;
  // 전역 기본값(COPYRIGHT_TEXT_*). "전역 기본값으로 되돌리기"에 쓴다
  defaults: CopyrightTextSettings;
}

export interface CopyrightSettingsService {
  getSettings(ownerId: string, projectId: string): Promise<CopyrightSettingsView>;
  updateSettings(
    ownerId: string,
    projectId: string,
    body: UpdateCopyrightSettingsBody,
  ): Promise<UpdatedCopyrightSettings>;
}

type HistoryRow = typeof copyrightSettingsHistory.$inferSelect;

const toEntry = (row: HistoryRow): CopyrightSettingsHistoryEntry => ({
  id: row.id,
  before: { textWarnChars: row.warnBefore, textBlockChars: row.blockBefore },
  after: { textWarnChars: row.warnAfter, textBlockChars: row.blockAfter },
  changedAt: row.changedAt.toISOString(),
});

export function createCopyrightSettingsService(
  deps: CopyrightSettingsServiceDeps,
): CopyrightSettingsService {
  const { db, clock, defaults } = deps;

  // 보관 프로젝트도 조회는 된다(검토 기록 탭 3, FR-480).
  async function getSettings(ownerId: string, projectId: string): Promise<CopyrightSettingsView> {
    const project = await getOwnedOrThrow(db, ownerId, projects, projectId, 'PROJECT_NOT_FOUND');
    const rows = await scoped(db, ownerId)
      .select()
      .from(copyrightSettingsHistory, eq(copyrightSettingsHistory.projectId, projectId))
      .orderBy(desc(copyrightSettingsHistory.changedAt), desc(copyrightSettingsHistory.id));
    return {
      settings: {
        textWarnChars: project.copyrightTextWarnChars,
        textBlockChars: project.copyrightTextBlockChars,
      },
      defaults,
      history: rows.map(toEntry),
    };
  }

  function updateSettings(
    ownerId: string,
    projectId: string,
    body: UpdateCopyrightSettingsBody,
  ): Promise<UpdatedCopyrightSettings> {
    return db.transaction(async (tx) => {
      const project = await lockProjectForChange(tx, ownerId, projectId);
      const before: CopyrightTextSettings = {
        textWarnChars: project.copyrightTextWarnChars,
        textBlockChars: project.copyrightTextBlockChars,
      };
      const after: CopyrightTextSettings = {
        textWarnChars: body.textWarnChars,
        textBlockChars: body.textBlockChars,
      };
      if (
        before.textWarnChars === after.textWarnChars &&
        before.textBlockChars === after.textBlockChars
      ) {
        return { settings: before, historyEntry: null, changed: false };
      }
      const now = new Date(clock.now());
      await setProjectCopyrightChars(tx, ownerId, projectId, after, now);
      const [row] = await tx
        .insert(copyrightSettingsHistory)
        .values({
          id: uuidv7(),
          ownerId,
          projectId,
          warnBefore: before.textWarnChars,
          blockBefore: before.textBlockChars,
          warnAfter: after.textWarnChars,
          blockAfter: after.textBlockChars,
          changedBy: ownerId,
          changedAt: now,
          createdAt: now,
        })
        .returning();
      if (row === undefined)
        throw new Error('[copyright] copyright_settings_history INSERT 결과 없음');
      return { settings: after, historyEntry: toEntry(row), changed: true };
    });
  }

  return { getSettings, updateSettings };
}

const globalForCopyrightSettings = globalThis as typeof globalThis & {
  __nowriteCopyrightSettingsService?: CopyrightSettingsService;
};

// 앱 기본 인스턴스(D-302). 통합 테스트는 전역 슬롯에 FakeClock 인스턴스를 넣는다.
export function getCopyrightSettingsService(): CopyrightSettingsService {
  globalForCopyrightSettings.__nowriteCopyrightSettingsService ??= createCopyrightSettingsService({
    db: getDb(),
    clock: systemClock,
    defaults: {
      textWarnChars: env.COPYRIGHT_TEXT_WARN_CHARS,
      textBlockChars: env.COPYRIGHT_TEXT_BLOCK_CHARS,
    },
  });
  return globalForCopyrightSettings.__nowriteCopyrightSettingsService;
}
