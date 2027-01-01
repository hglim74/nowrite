import 'server-only';

// J7 프로젝트 입력 보고서 조립 입력(06 FR-411, 09 1.8). 대상은 설정 리비전(project_settings_revisions)이고,
// input_filter만 applicable = true, 나머지 5종은 비적용이다(06 FR-401 매트릭스).
import { COPYRIGHT_ITEM_CODES } from '@/db/schema/enums';
import type { CopyrightSettingsSnapshot, InputFilterResult } from '@/db/schema/json-types';

import type { CopyrightTarget, ItemOutcome } from '../types';
import type { ProjectInputSource } from './repository';
import { inputFilterSummary, toInputFilterDraft } from './result';

export function buildProjectInputTarget(
  ownerId: string,
  source: ProjectInputSource,
  result: InputFilterResult,
  options: { genreTemplateVersion: string; settingsSnapshot: CopyrightSettingsSnapshot },
): CopyrightTarget {
  return {
    ownerId,
    projectId: source.projectId,
    targetType: 'project_input',
    targetId: source.projectId,
    versionId: source.settingsRevisionId,
    versionNo: source.settingsRev,
    subjectKind: 'project_input',
    episodeNumber: null,
    text: '',
    fields: source.inputs.flatMap((input) =>
      input.field === null ? [] : [{ name: input.field, text: input.text }],
    ),
    // 리비전 입력 4필드 해시(07 5.5 input_hash)
    contentHash: source.inputHash,
    authorship: null,
    versionSource: null,
    inputFilterResult: result,
    properNounSeeds: null,
    genreTemplate: source.genreTemplate,
    genreTemplateVersion: options.genreTemplateVersion,
    excludeSourceVersionIds: [],
    settingsSnapshot: options.settingsSnapshot,
  };
}

// 항목 결과 6종. 발견 사항 구간은 필드 문자열 기준이고 excerpt는 그 필드에서 잘라 낸다(06 FR-402).
export function projectInputOutcomes(
  source: ProjectInputSource,
  result: InputFilterResult,
  startedAt: Date,
  completedAt: Date,
): ItemOutcome[] {
  return COPYRIGHT_ITEM_CODES.map((itemCode): ItemOutcome => {
    if (itemCode !== 'input_filter') return { itemCode, applicable: false };
    return {
      itemCode,
      applicable: true,
      status: 'completed',
      startedAt,
      completedAt,
      output: {
        findings: result.findings.map((finding) => toInputFilterDraft(finding, source.inputs)),
        summary: inputFilterSummary(result),
        model: result.model,
        extra: {
          origin: result.origin,
          status: result.status,
          promptVersion: result.promptVersion,
        },
      },
    };
  });
}
