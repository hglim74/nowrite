import 'server-only';

// 문서 6종 파서(10 3.9, D-138)와 구조 검사(03 FR-110~116). 둘 다 같은 분석기를 쓰는 순수 함수다.
import type { StructureWarning } from '@/db/schema/json-types';
import type { DocumentType } from '@/db/schema/enums';

import { analyzeArcStructure } from './arc-structure';
import { analyzeCharacters } from './characters';
import { StructureCollector, type StructureCheckProject } from './collector';
import { analyzeEpisodeOutline } from './episode-outline';
import type { DocumentParsed } from './parsed';
import { analyzeProjectBrief } from './project-brief';
import { analyzeStyleGuide } from './style-guide';
import { analyzeWorldbuilding } from './worldbuilding';

const analyze = (type: DocumentType, c: StructureCollector): DocumentParsed => {
  switch (type) {
    case 'project_brief':
      return { type, data: analyzeProjectBrief(c) };
    case 'worldbuilding':
      return { type, data: analyzeWorldbuilding(c) };
    case 'characters':
      return { type, data: analyzeCharacters(c) };
    case 'arc_structure':
      return { type, data: analyzeArcStructure(c) };
    case 'episode_outline':
      return { type, data: analyzeEpisodeOutline(c) };
    case 'style_guide':
      return { type, data: analyzeStyleGuide(c) };
  }
};

// Markdown → 3.9 파싱 스키마 객체. 읽지 못한 행·항목은 결과에서 빠진다(프로젝트 값이 필요한 검사는 건너뜀).
export const parseDocument = (type: DocumentType, markdown: string): DocumentParsed =>
  analyze(type, new StructureCollector(markdown, null));

// 03 FR-110-3 구조 검사. 버전 저장 시마다 실행해 `structure_warnings`에 담는다.
export const validateDocumentStructure = (
  type: DocumentType,
  markdown: string,
  project: StructureCheckProject,
): StructureWarning[] => {
  const c = new StructureCollector(markdown, project);
  analyze(type, c);
  return c.warnings;
};

// 파싱 결과와 경고를 한 번에(저장 경로가 둘 다 필요할 때 두 번 읽지 않도록).
export const analyzeDocument = (
  type: DocumentType,
  markdown: string,
  project: StructureCheckProject,
): { parsed: DocumentParsed; warnings: StructureWarning[] } => {
  const c = new StructureCollector(markdown, project);
  return { parsed: analyze(type, c), warnings: c.warnings };
};

export type { StructureCheckProject } from './collector';
export * from './parsed';
