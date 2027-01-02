// 회차 조회 요청 스키마(08 3.4 E-01·E-02). 클라이언트도 import하므로 server-only·Node 모듈을 import하지 않는다(01 7.4).
import { z } from 'zod';

const booleanParam = z.enum(['true', 'false']).transform((value) => value === 'true');

export const episodesParamsSchema = z.strictObject({
  projectId: z.uuid(),
});

export const episodeParamsSchema = episodesParamsSchema.extend({
  episodeNumber: z.coerce.number().int().min(1).max(500),
});

// E-01. `page` 생략 시 서버가 진행 중 회차가 든 페이지를 고른다(08 1.6).
export const listEpisodesQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).optional(),
  filter: z.enum(['all', 'locked', 'unlocked']).default('all'),
  includeDiscarded: booleanParam.default(false),
});
export type ListEpisodesQuery = z.output<typeof listEpisodesQuerySchema>;

// E-02. 폐기 회차는 `episodeId`로 조회한다(08 1.2).
export const getEpisodeQuerySchema = z.strictObject({
  includeDiscarded: booleanParam.default(false),
  episodeId: z.uuid().optional(),
});
export type GetEpisodeQuery = z.output<typeof getEpisodeQuerySchema>;
