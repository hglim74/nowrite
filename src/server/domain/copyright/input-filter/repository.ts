import 'server-only';

// 입력 필터 조회(06 FR-411, 09 1.8). J7 검사 원천(설정 리비전의 입력 4필드)과 ① 생성이 복사할 같은 settings_rev의
// project_input 보고서 발견 사항을 읽는다. 쓰기는 보고서 리포지토리(insertCopyrightReport)가 한다.
import { and, asc, desc, eq } from 'drizzle-orm';

import type { DbOrTx } from '@/db/client';
import { findOwned, scoped } from '@/db/owner-scope';
import {
  copyrightFindings,
  copyrightReports,
  projects,
  projectSettingsRevisions,
} from '@/db/schema';
import type { GenreTemplate } from '@/db/schema/enums';
import type { InputFilterFinding } from '@/db/schema/json-types';

import { type InputFilterInput, projectInputFields } from './result';

export interface ProjectInputSource {
  projectId: string;
  settingsRevisionId: string;
  settingsRev: number;
  inputHash: string;
  genreTemplate: GenreTemplate;
  inputs: InputFilterInput[];
  // 보고서 settings_snapshot용 프로젝트 기준값(06 FR-442)
  textWarnChars: number;
  textBlockChars: number;
}

// J7 payload의 설정 리비전. 리비전이 없거나 다른 프로젝트 것이면 null(불변식 위반).
export async function loadProjectInputSource(
  db: DbOrTx,
  ownerId: string,
  projectId: string,
  settingsRevisionId: string,
): Promise<ProjectInputSource | null> {
  const revision = await findOwned(db, ownerId, projectSettingsRevisions, settingsRevisionId);
  const project = await findOwned(db, ownerId, projects, projectId);
  if (revision === null || project === null || revision.projectId !== projectId) return null;
  return {
    projectId,
    settingsRevisionId: revision.id,
    settingsRev: revision.rev,
    inputHash: revision.inputHash,
    genreTemplate: revision.genreTemplate,
    inputs: projectInputFields(revision),
    textWarnChars: project.copyrightTextWarnChars,
    textBlockChars: project.copyrightTextBlockChars,
  };
}

// ① 생성이 복사할 보고서가 없을 때 함께 검사할 입력 4필드(06 FR-411, 10 5.3). 리비전이 없으면 null.
export async function loadProjectInputsByRev(
  db: DbOrTx,
  ownerId: string,
  projectId: string,
  settingsRev: number,
): Promise<InputFilterInput[] | null> {
  const [revision] = await scoped(db, ownerId)
    .select()
    .from(
      projectSettingsRevisions,
      eq(projectSettingsRevisions.projectId, projectId),
      eq(projectSettingsRevisions.rev, settingsRev),
    )
    .limit(1);
  return revision === undefined ? null : projectInputFields(revision);
}

const FINDING_KEYS = ['kind', 'name', 'detector'] as const;

// 저장된 발견 사항 details → InputFilterFinding(06 FR-410 출력 형식의 역변환)
function toInputFilterFinding(
  row: Pick<typeof copyrightFindings.$inferSelect, 'details' | 'spanStart' | 'spanEnd'>,
): InputFilterFinding | null {
  const d = row.details as Partial<Record<string, unknown>>;
  if (FINDING_KEYS.some((key) => typeof d[key] !== 'string')) return null;
  const finding: InputFilterFinding = {
    kind: d.kind as InputFilterFinding['kind'],
    name: d.name as string,
    detector: d.detector as InputFilterFinding['detector'],
    span:
      row.spanStart === null || row.spanEnd === null
        ? null
        : { start: row.spanStart, end: row.spanEnd },
  };
  if (typeof d.field === 'string') finding.field = d.field;
  if (typeof d.patternId === 'string') finding.patternId = d.patternId;
  if (typeof d.lexiconEntryId === 'string') finding.lexiconEntryId = d.lexiconEntryId;
  if (d.confidence === 'high' || d.confidence === 'medium') finding.confidence = d.confidence;
  return finding;
}

// ① 생성의 프로젝트 입력 복사(06 FR-411). 같은 settings_rev로 완료된 최신 project_input 보고서의 발견 사항, 없으면 null.
export async function findProjectInputFindings(
  db: DbOrTx,
  ownerId: string,
  projectId: string,
  settingsRev: number,
): Promise<{ reportId: string; findings: InputFilterFinding[] } | null> {
  const q = scoped(db, ownerId);
  const [revision] = await q
    .select({ id: projectSettingsRevisions.id })
    .from(
      projectSettingsRevisions,
      eq(projectSettingsRevisions.projectId, projectId),
      eq(projectSettingsRevisions.rev, settingsRev),
    )
    .limit(1);
  if (revision === undefined) return null;
  const [report] = await q
    .select({ id: copyrightReports.id })
    .from(
      copyrightReports,
      and(
        eq(copyrightReports.projectId, projectId),
        eq(copyrightReports.targetType, 'project_input'),
        eq(copyrightReports.projectSettingsRevisionId, revision.id),
      ),
    )
    .orderBy(desc(copyrightReports.createdAt), desc(copyrightReports.id))
    .limit(1);
  if (report === undefined) return null;
  const rows = await q
    .select({
      details: copyrightFindings.details,
      spanStart: copyrightFindings.spanStart,
      spanEnd: copyrightFindings.spanEnd,
    })
    .from(
      copyrightFindings,
      eq(copyrightFindings.reportId, report.id),
      eq(copyrightFindings.itemCode, 'input_filter'),
    )
    .orderBy(asc(copyrightFindings.ordinal));
  return {
    reportId: report.id,
    findings: rows.flatMap((row) => toInputFilterFinding(row) ?? []),
  };
}
