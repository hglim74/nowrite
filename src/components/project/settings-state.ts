// 프로젝트 설정 시트 입력 상태·변경 필드 계산(11 5.3.1, 03 FR-106·107). React 없이 순수 함수로 두어 단위 테스트한다.
import type { ProjectData, ProjectSettingsPatch } from '@/hooks/use-project';

import { formatIntegerField, parseIntegerField } from './wizard/wizard-state';

export interface SettingsValues {
  title: string;
  genreTemplate: string;
  keywords: string[];
  forbiddenElements: string[];
  ideaMemo: string;
  charsMin: string;
  charsMax: string;
  lengthTolerance: string;
  totalEpisodes: string;
}

export const settingsValuesOf = (project: ProjectData): SettingsValues => ({
  title: project.title,
  genreTemplate: project.genreTemplate,
  keywords: [...project.keywords],
  forbiddenElements: [...project.forbiddenElements],
  ideaMemo: project.ideaMemo,
  charsMin: formatIntegerField(String(project.charsPerEpisode.min)),
  charsMax: formatIntegerField(String(project.charsPerEpisode.max)),
  lengthTolerance: String(project.lengthTolerance),
  totalEpisodes: formatIntegerField(String(project.totalEpisodes)),
});

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((item, k) => item === b[k]);

// ① 입력 설정(설정 리비전을 올리는 필드, 03 FR-106 표 첫 행)
export const INPUT_SETTING_FIELDS = [
  'genreTemplate',
  'keywords',
  'forbiddenElements',
  'ideaMemo',
] as const;

// 바뀐 필드만 보낸다. 키워드 순서만 바뀌어도 "바뀜"이다(03 FR-106). `baseSettingsRev`는 항상 넣는다(D-109).
export const settingsPatchOf = (
  project: ProjectData,
  values: SettingsValues,
): ProjectSettingsPatch => {
  const patch: ProjectSettingsPatch = { baseSettingsRev: project.settingsRev };
  if (values.title !== project.title) patch.title = values.title;
  if (values.genreTemplate !== project.genreTemplate) patch.genreTemplate = values.genreTemplate;
  if (!sameList(values.keywords, project.keywords)) patch.keywords = values.keywords;
  if (!sameList(values.forbiddenElements, project.forbiddenElements)) {
    patch.forbiddenElements = values.forbiddenElements;
  }
  if (values.ideaMemo !== project.ideaMemo) patch.ideaMemo = values.ideaMemo;
  const min = parseIntegerField(values.charsMin);
  const max = parseIntegerField(values.charsMax);
  if (min !== project.charsPerEpisode.min || max !== project.charsPerEpisode.max) {
    patch.charsPerEpisode = { min, max };
  }
  const tolerance = parseIntegerField(values.lengthTolerance);
  if (tolerance !== project.lengthTolerance) patch.lengthTolerance = tolerance;
  const total = parseIntegerField(values.totalEpisodes);
  if (total !== project.totalEpisodes) patch.totalEpisodes = total;
  return patch;
};

export const hasChanges = (patch: ProjectSettingsPatch): boolean => Object.keys(patch).length > 1;

export const changesInputSettings = (patch: ProjectSettingsPatch): boolean =>
  INPUT_SETTING_FIELDS.some((field) => patch[field] !== undefined);

// 03 FR-107: ④⑤ 둘 다 버전이 없고 활성 작업도 없을 때만 총 회차를 바꿀 수 있다.
export const totalEpisodesEditable = (project: ProjectData): boolean =>
  project.documents
    .filter((doc) => doc.type === 'arc_structure' || doc.type === 'episode_outline')
    .every((doc) => doc.currentVersionNo === null && doc.activeJob === null);

// 저장 전 확인 모달(03 FR-106): ①이 승인됐고 ① 입력 설정이 바뀔 때
export const needsBriefStaleConfirm = (
  project: ProjectData,
  patch: ProjectSettingsPatch,
): boolean =>
  changesInputSettings(patch) &&
  project.documents.some((doc) => doc.type === 'project_brief' && doc.status === 'approved');

// 서버 400 `details.fields[]`(08 1.5)를 화면 필드 키로 모은다. `keywords[0]`는 `keywords`에 붙이고 필드마다 첫 문구만 둔다.
export const serverFieldErrors = (details: Record<string, unknown> | undefined) => {
  const errors: Record<string, string> = {};
  const fields = details?.fields;
  if (!Array.isArray(fields)) return errors;
  for (const item of fields) {
    if (typeof item !== 'object' || item === null) continue;
    const { field, message } = item as { field?: unknown; message?: unknown };
    if (typeof field !== 'string' || typeof message !== 'string') continue;
    const key = field.replace(/\.?\[\d+\]/g, '');
    errors[key] ??= message;
  }
  return errors;
};
