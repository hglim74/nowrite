import { isPgEnum } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import * as enums from '@/db/schema/enums';

import { extractCodes, parseMarkdownTable, readSpecSection } from '../../helpers/spec-table';

// pgEnum 이름 → 값 배열 상수. 배열과 pgEnum이 같은 원본을 쓰는지 함께 본다(D-370).
const ARRAYS: Record<string, readonly string[]> = {
  document_status: enums.DOCUMENT_STATUSES,
  stale_reason: enums.STALE_REASONS,
  episode_status: enums.EPISODE_STATUSES,
  plan_revision_status: enums.PLAN_REVISION_STATUSES,
  copyright_verdict: enums.COPYRIGHT_VERDICTS,
  approval_target: enums.APPROVAL_TARGETS,
  approval_decision: enums.APPROVAL_DECISIONS,
  document_type: enums.DOCUMENT_TYPES,
  genre_template: enums.GENRE_TEMPLATES,
  created_by: enums.CREATED_BY,
  document_version_source: enums.DOCUMENT_VERSION_SOURCES,
  beats_version_source: enums.BEATS_VERSION_SOURCES,
  episode_version_source: enums.EPISODE_VERSION_SOURCES,
  plan_revision_kind: enums.PLAN_REVISION_KINDS,
  dictionary_entry_kind: enums.DICTIONARY_ENTRY_KINDS,
  character_role: enums.CHARACTER_ROLES,
  copyright_target_type: enums.COPYRIGHT_TARGET_TYPES,
  copyright_item_code: enums.COPYRIGHT_ITEM_CODES,
  consistency_status: enums.CONSISTENCY_STATUSES,
  job_type: enums.JOB_TYPES,
  job_queue: enums.JOB_QUEUES,
  job_status: enums.JOB_STATUSES,
  job_target_type: enums.JOB_TARGET_TYPES,
  text_source_type: enums.TEXT_SOURCE_TYPES,
  export_format: enums.EXPORT_FORMATS,
  export_status: enums.EXPORT_STATUSES,
};

const pgEnums = Object.values(enums as Record<string, unknown>).filter(isPgEnum);
const pgEnumByName = new Map(pgEnums.map((e) => [e.enumName, e]));

// 표의 첫 열(이름)과 둘째 열(값)을 [이름, 값[]]로 읽는다.
const specEnums = (relPath: string, heading: string): [string, string[]][] =>
  parseMarkdownTable(readSpecSection(relPath, heading)).map((row) => {
    const [name] = extractCodes(row[0] ?? '');
    return [name ?? '', extractCodes(row[1] ?? '')];
  });

const STATE_ENUMS = specEnums('spec/02-state-machines.md', '### 9.1');
const DATA_STATE_ENUMS = specEnums('spec/design/07-data-model.md', '### 4.1');
const FR_ENUMS = specEnums('spec/design/07-data-model.md', '### 4.2');

const expectEnum = (name: string, values: string[]) => {
  expect(ARRAYS[name], name).toEqual(values);
  const pgEnum = pgEnumByName.get(name);
  expect(pgEnum?.enumName, name).toBe(name);
  expect(pgEnum?.enumValues, name).toEqual(values);
};

describe('enums', () => {
  it('T-101 02 9.1 상태 enum 7개는 배열·pgEnum 값과 순서까지 1:1이다', () => {
    expect(STATE_ENUMS).toHaveLength(7);
    for (const [name, values] of STATE_ENUMS) expectEnum(name, values);
  });

  it('T-101 07 4.1 표는 02 9.1과 같고 배열·pgEnum과 1:1이다', () => {
    expect(DATA_STATE_ENUMS).toEqual(STATE_ENUMS);
    for (const [name, values] of DATA_STATE_ENUMS) expectEnum(name, values);
  });

  it('T-101 07 4.2 FR 코드값 enum 19개는 배열·pgEnum 값과 순서까지 1:1이다', () => {
    expect(FR_ENUMS).toHaveLength(19);
    for (const [name, values] of FR_ENUMS) expectEnum(name, values);
  });

  it('T-101 07 4.1·4.2 역방향: enums.ts의 pgEnum 26개 이름 집합이 명세 표와 같다', () => {
    const specNames = [...DATA_STATE_ENUMS, ...FR_ENUMS].map(([name]) => name);
    expect(pgEnums).toHaveLength(26);
    expect(new Set(pgEnumByName.keys())).toEqual(new Set(specNames));
    expect(new Set(Object.keys(ARRAYS))).toEqual(new Set(specNames));
  });

  it('T-101 07 4.3 pgEnum 26개 이름·값 스냅샷', () => {
    const snapshot = Object.fromEntries(pgEnums.map((e) => [e.enumName, e.enumValues.join(',')]));
    expect(snapshot).toMatchInlineSnapshot(`
      {
        "approval_decision": "approve,request_changes,reject",
        "approval_target": "document,episode_beats,episode,plan_revision",
        "beats_version_source": "ai_generate,human_edit",
        "character_role": "main,supporting",
        "consistency_status": "clean,issues_found",
        "copyright_item_code": "input_filter,proper_noun,plot_similarity,text_similarity,quotation,trademark_person",
        "copyright_target_type": "document,episode,project_input",
        "copyright_verdict": "pass,warn,block",
        "created_by": "ai,human",
        "dictionary_entry_kind": "person,place,organization,ability,item,event,other",
        "document_status": "draft,copyright_check,in_review,approved,blocked,stale",
        "document_type": "project_brief,worldbuilding,characters,arc_structure,episode_outline,style_guide",
        "document_version_source": "ai_generate,ai_revise,human_edit,revert",
        "episode_status": "pending,beats_draft,beats_approved,generating,checking,in_review,editing,blocked,locked,discarded",
        "episode_version_source": "ai_generate,ai_regenerate_full,ai_regenerate_beat,human_edit,revert",
        "export_format": "json,csv",
        "export_status": "pending,ready,failed",
        "genre_template": "romance_fantasy,modern_fantasy,wuxia,fantasy",
        "job_queue": "generation,check,maintenance",
        "job_status": "queued,running,succeeded,failed,canceled",
        "job_target_type": "project,document,document_version,episode,episode_version,plan_revision",
        "job_type": "document_generation,beat_generation,episode_generation,plan_revision,copyright_check,consistency_check,input_filter,episode_summary,state_extraction,text_index,embedding_index,review_log_export",
        "plan_revision_kind": "extend,shrink",
        "plan_revision_status": "generating,proposed,approved,rejected,failed",
        "stale_reason": "upstream_changed,project_settings_changed,plan_revision",
        "text_source_type": "document,episode",
      }
    `);
  });
});
