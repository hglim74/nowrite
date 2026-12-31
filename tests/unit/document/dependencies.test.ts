import { describe, expect, it } from 'vitest';

import {
  DOCUMENT_TYPES,
  type DocumentStatus,
  type DocumentType,
  STALE_REASONS,
} from '@/db/schema/enums';
import {
  assertDocumentGraph,
  canReconfirm,
  currentBasis,
  DependencyCycleError,
  DIRECT_DEPENDENCIES,
  directDependents,
  DOCUMENT_TOPOLOGICAL_ORDER,
  type DocumentGraph,
  type DocumentStatusMap,
  isBasisCurrent,
  topologicalOrder,
  transitiveDependents,
  unapprovedDependencies,
} from '@/server/domain/document/dependencies';

import { parseMarkdownTable, readSpecSection } from '../../helpers/spec-table';

// 명세 표의 ①~⑥ 기호 ↔ 문서 type
const SYMBOLS: Record<string, DocumentType> = {
  '①': 'project_brief',
  '②': 'worldbuilding',
  '③': 'characters',
  '④': 'arc_structure',
  '⑤': 'episode_outline',
  '⑥': 'style_guide',
};

const toTypes = (cell: string): DocumentType[] =>
  (cell.match(/[①②③④⑤⑥]/gu) ?? []).map((symbol) => SYMBOLS[symbol]!);

const rowType = (cell: string): DocumentType => {
  const type = toTypes(cell)[0];
  if (!type) throw new Error(`문서 기호가 없는 행: ${cell}`);
  return type;
};

const withEdges = (patch: Partial<DocumentGraph>): DocumentGraph => ({
  ...DIRECT_DEPENDENCIES,
  ...patch,
});

describe('의존 그래프 위상 정렬(02 3.1, EC-DOC-04)', () => {
  it('EC-DOC-04 위상 정렬은 ①②③④⑤⑥ 순서', () => {
    const expected = ['①', '②', '③', '④', '⑤', '⑥'].map(rowType);
    expect(topologicalOrder()).toEqual(expected);
    expect(DOCUMENT_TOPOLOGICAL_ORDER).toEqual(expected);
    expect(assertDocumentGraph()).toEqual(expected);
  });

  it('EC-DOC-04 동률 후보는 DOCUMENT_TYPES 순서로 고른다', () => {
    const flat = Object.fromEntries(DOCUMENT_TYPES.map((t) => [t, []])) as unknown as DocumentGraph;
    expect(topologicalOrder(flat)).toEqual([...DOCUMENT_TYPES]);
  });

  it('EC-DOC-04 순환 그래프 주입 시 DependencyCycleError(①이 ③에 의존)', () => {
    const cyclic = withEdges({ project_brief: ['characters'] });
    expect(() => topologicalOrder(cyclic)).toThrow(DependencyCycleError);
    expect(() => assertDocumentGraph(cyclic)).toThrow(DependencyCycleError);
    try {
      topologicalOrder(cyclic);
    } catch (error) {
      expect(error).toBeInstanceOf(DependencyCycleError);
      expect((error as DependencyCycleError).name).toBe('DependencyCycleError');
      expect((error as DependencyCycleError).cycle).toEqual([...DOCUMENT_TYPES]);
    }
  });

  it('EC-DOC-04 자기 자신 의존도 DependencyCycleError이고 순환에 남은 type만 담는다', () => {
    const selfLoop = withEdges({ style_guide: ['project_brief', 'style_guide'] });
    expect(() => topologicalOrder(selfLoop)).toThrow(
      expect.objectContaining({ cycle: ['style_guide'] }),
    );
  });

  it('EC-DOC-04 순환 그래프에서 transitiveDependents도 DependencyCycleError', () => {
    const cyclic = withEdges({ project_brief: ['characters'] });
    expect(() => transitiveDependents('worldbuilding', cyclic)).toThrow(DependencyCycleError);
  });

  it('EC-DOC-04 알 수 없는 type을 가리키면 DependencyCycleError가 아닌 일반 Error', () => {
    const broken = withEdges({ worldbuilding: ['unknown' as DocumentType] });
    let caught: unknown;
    try {
      topologicalOrder(broken);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(DependencyCycleError);
    expect((caught as Error).message).toContain('unknown');
  });
});

describe('직접·전이적 하위(02 3.1, FR-140)', () => {
  const rows = parseMarkdownTable(readSpecSection('spec/02-state-machines.md', '### 3.1'));

  it('FR-140 02 3.1 표는 6종을 모두 다룬다', () => {
    expect(rows.map((row) => rowType(row[0] ?? ''))).toEqual([...DOCUMENT_TYPES]);
  });

  it.each(rows.map((row) => [rowType(row[0] ?? ''), row] as const))(
    'FR-140 %s의 직접 의존·직접 하위·전이적 하위가 02 3.1 표와 같다',
    (type, [, depends = '', direct = '', transitive = '']) => {
      expect(DIRECT_DEPENDENCIES[type]).toEqual(toTypes(depends));
      expect(directDependents(type)).toEqual(toTypes(direct));
      expect(transitiveDependents(type)).toEqual(toTypes(transitive));
    },
  );

  it('FR-140 ② 새 내용 승인 시 전파 대상은 ③④⑤⑥', () => {
    expect(transitiveDependents('worldbuilding')).toEqual([
      'characters',
      'arc_structure',
      'episode_outline',
      'style_guide',
    ]);
  });

  it('FR-140 주입한 그래프에서도 하위를 계산하고 위상 순서로 정렬한다', () => {
    // ⑥이 ⑤에 의존하도록 바꾸면 ④의 하위는 ⑤⑥, ⑤의 직접 하위는 ⑥
    const graph = withEdges({ style_guide: ['episode_outline'] });
    expect(transitiveDependents('arc_structure', graph)).toEqual([
      'episode_outline',
      'style_guide',
    ]);
    expect(directDependents('episode_outline', graph)).toEqual(['style_guide']);
  });
});

describe('선행 조건(03 FR-120)', () => {
  it('FR-120 DIRECT_DEPENDENCIES가 03 FR-120 표와 같다', () => {
    const rows = parseMarkdownTable(
      readSpecSection('spec/requirements/03-fr-project-documents.md', '### FR-120'),
    );
    const table = Object.fromEntries(
      // ⑥ 행의 "(④⑤와 병행 가능)" 같은 괄호 설명은 의존 목록이 아니다.
      rows.map(([doc = '', required = '']) => [
        rowType(doc),
        toTypes(required.replace(/\(.*\)/, '')),
      ]),
    );
    expect(table).toEqual(DIRECT_DEPENDENCIES);
  });
});

// 지정하지 않은 문서는 draft·승인 버전 없음. approved면 `<type>-v1`을 승인 버전으로 둔다.
const statusMap = (statuses: Partial<Record<DocumentType, DocumentStatus>>): DocumentStatusMap =>
  Object.fromEntries(
    DOCUMENT_TYPES.map((type) => {
      const status = statuses[type] ?? 'draft';
      return [type, { status, approvedVersionId: status === 'approved' ? `${type}-v1` : null }];
    }),
  ) as unknown as DocumentStatusMap;

describe('직접 의존 승인 판정(G-DEPS, 03 FR-120)', () => {
  it('AC-120-1 ① approved, ② in_review → ③ 미승인 목록은 ["worldbuilding"]', () => {
    const docs = statusMap({ project_brief: 'approved', worldbuilding: 'in_review' });
    expect(unapprovedDependencies('characters', docs)).toEqual(['worldbuilding']);
  });

  it('AC-120-2 ①②③ approved, ④ draft → ⑥ 미승인 목록은 비어 있다', () => {
    const docs = statusMap({
      project_brief: 'approved',
      worldbuilding: 'approved',
      characters: 'approved',
    });
    expect(unapprovedDependencies('style_guide', docs)).toEqual([]);
  });

  it('AC-120-3 ① draft → ② 미승인 목록은 ["project_brief"]', () => {
    expect(unapprovedDependencies('worldbuilding', statusMap({}))).toEqual(['project_brief']);
  });

  it('FR-120 ①은 의존이 없어 항상 빈 목록, 여러 미승인은 위상 순서', () => {
    expect(unapprovedDependencies('project_brief', statusMap({}))).toEqual([]);
    const docs = statusMap({ worldbuilding: 'approved', characters: 'stale' });
    expect(unapprovedDependencies('arc_structure', docs)).toEqual(['project_brief', 'characters']);
  });
});

describe('근거 버전 판정(G-BASIS, 02 2.4)', () => {
  const docs = statusMap({
    project_brief: 'approved',
    worldbuilding: 'approved',
    characters: 'approved',
  });

  it('G-BASIS ②~⑥ basis가 직접 의존의 현재 승인 버전과 모두 같으면 참', () => {
    const basis = { project_brief: 'project_brief-v1', worldbuilding: 'worldbuilding-v1' };
    expect(isBasisCurrent('characters', basis, docs, 1)).toBe(true);
  });

  it('G-BASIS 승인 버전이 바뀐 의존이 있으면 거짓(DOCUMENT_BASIS_OUTDATED)', () => {
    const basis = { project_brief: 'project_brief-v1', worldbuilding: 'worldbuilding-v0' };
    expect(isBasisCurrent('characters', basis, docs, 1)).toBe(false);
  });

  it('G-BASIS 의존 항목이 누락되면 거짓', () => {
    expect(isBasisCurrent('characters', { project_brief: 'project_brief-v1' }, docs, 1)).toBe(
      false,
    );
  });

  it('G-BASIS 의존의 승인 버전이 null이면 basis 값과 상관없이 거짓', () => {
    const basis = { project_brief: 'project_brief-v1' };
    expect(isBasisCurrent('worldbuilding', basis, statusMap({}), 1)).toBe(false);
  });

  it('G-BASIS basis가 null이면 거짓', () => {
    expect(isBasisCurrent('characters', null, docs, 1)).toBe(false);
    expect(isBasisCurrent('project_brief', null, docs, 1)).toBe(false);
  });

  it('G-BASIS ①은 project_settings_rev가 현재 설정 리비전과 같을 때만 참', () => {
    expect(isBasisCurrent('project_brief', { project_settings_rev: 3 }, docs, 3)).toBe(true);
    expect(isBasisCurrent('project_brief', { project_settings_rev: 2 }, docs, 3)).toBe(false);
    expect(isBasisCurrent('project_brief', { worldbuilding: 'x' }, docs, 3)).toBe(false);
  });

  it('G-BASIS ②~⑥에 ① 형식 basis가 들어오면 거짓', () => {
    expect(isBasisCurrent('worldbuilding', { project_settings_rev: 1 }, docs, 1)).toBe(false);
  });

  it('TD-06 currentBasis는 직접 의존의 현재 승인 버전 맵, ①은 설정 리비전', () => {
    expect(currentBasis('characters', docs, 5)).toEqual({
      project_brief: 'project_brief-v1',
      worldbuilding: 'worldbuilding-v1',
    });
    expect(currentBasis('project_brief', docs, 5)).toEqual({ project_settings_rev: 5 });
    const basis = currentBasis('characters', docs, 5);
    expect(isBasisCurrent('characters', basis, docs, 5)).toBe(true);
  });

  it('TD-01 currentBasis는 승인 버전이 없는 의존을 넣지 않는다', () => {
    expect(currentBasis('style_guide', docs, 1)).toEqual({
      project_brief: 'project_brief-v1',
      characters: 'characters-v1',
    });
    expect(currentBasis('episode_outline', docs, 1)).toEqual({});
  });
});

describe('재확인 가능 여부(TD-07, D-35)', () => {
  it.each([
    ['upstream_changed', true],
    ['project_settings_changed', true],
    ['plan_revision', false],
  ] as const)('AC-142-3 D-35 stale_reason=%s 재확인 가능=%s', (reason, expected) => {
    expect(canReconfirm(reason)).toBe(expected);
  });

  it('D-35 테스트가 stale 사유 3종을 모두 다룬다', () => {
    expect([...STALE_REASONS].sort()).toEqual(
      ['plan_revision', 'project_settings_changed', 'upstream_changed'].sort(),
    );
  });
});
