// P-07 POST /api/input-filter/preview(06 FR-411, 08 3.3). 프로젝트 생성 전 마법사 입력의 L1 미리보기. 저장하지 않는다.
import { previewInputFilter } from '@/server/domain/copyright';
import { inputFilterPreviewBodySchema } from '@/server/domain/copyright/schemas';
import { json, withRoute } from '@/server/http/route';

export const POST = withRoute(
  { route: '/api/input-filter/preview', body: inputFilterPreviewBodySchema },
  ({ body }) => Promise.resolve(json(200, previewInputFilter(body.text))),
);
