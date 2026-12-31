import 'server-only';

// 장르 템플릿을 P-DOC·P-BEAT·P-BODY 작업 지시 끝에 붙일 문자열로 만든다(10 8.1 쓰는 곳 표, 8.7).
import type { DocumentType } from '@/db/schema/enums';

import { renderTemplate } from '../prompts/render';
import type { GenreTemplateDef } from './types';

// conventionGuide는 ①④⑤ 생성 지시에만 붙는다(10 8.1 P-DOC-01·04·05).
const CONVENTION_GUIDE_DOCS: ReadonlySet<DocumentType> = new Set([
  'project_brief',
  'arc_structure',
  'episode_outline',
]);

const bullets = (items: readonly string[]): string => items.map((item) => `- ${item}`).join('\n');

const REQUIRED_TPL = '[장르 필수 설정 — 반드시 다룬다]\n{{items}}';
const CONVENTION_TPL = '[장르 관습 — 쓸 것 / 피할 상투]\n쓸 것:\n{{use}}\n피할 상투:\n{{avoid}}';
const DOCUMENT_GUIDANCE_TPL = '[장르 문서 지침 — {{label}}]\n{{guidance}}';
const EPISODE_GUIDANCE_TPL = '[장르 회차 지침 — {{label}}]\n{{guidance}}';

// 필수 설정(해당 문서 행이 있을 때) → 관습 가이드(①④⑤) → 문서 지침 순서로 빈 줄 하나를 두고 잇는다(D-596).
export function renderGenreDocumentGuidance(
  template: GenreTemplateDef,
  docType: DocumentType,
): string {
  const blocks: string[] = [];
  const required = template.requiredSettings.filter((row) => row.docType === docType);
  if (required.length > 0) {
    blocks.push(
      renderTemplate(REQUIRED_TPL, {
        items: bullets(required.map((row) => `${row.section}: ${row.item}`)),
      }),
    );
  }
  if (CONVENTION_GUIDE_DOCS.has(docType)) {
    blocks.push(
      renderTemplate(CONVENTION_TPL, {
        use: bullets(template.conventionGuide.use),
        avoid: bullets(template.conventionGuide.avoid),
      }),
    );
  }
  blocks.push(
    renderTemplate(DOCUMENT_GUIDANCE_TPL, {
      label: template.label,
      guidance: template.documentGuidance[docType],
    }),
  );
  return blocks.join('\n\n');
}

export function renderGenreEpisodeGuidance(template: GenreTemplateDef): string {
  return renderTemplate(EPISODE_GUIDANCE_TPL, {
    label: template.label,
    guidance: template.episodeGuidance,
  });
}
