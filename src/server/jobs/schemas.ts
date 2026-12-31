import 'server-only';

// J-01~J-03 요청 스키마(08 2.7·3.7, 1.6 커서). Route Handler가 직접 import한다.
import { z } from 'zod';

import { JOB_TYPES } from '@/db/schema/enums';

export const JOBS_PAGE_LIMIT_DEFAULT = 50;
export const JOBS_PAGE_LIMIT_MAX = 100;

export const jobParamsSchema = z.strictObject({ jobId: z.uuid() });
export const projectParamsSchema = z.strictObject({ projectId: z.uuid() });

export interface JobsCursor {
  createdAt: Date;
  id: string;
}

const cursorPayload = z.tuple([z.iso.datetime(), z.uuid()]);

// 정렬 키(created_at, id)를 base64url JSON으로 감싼 불투명 문자열(08 1.6, D-111).
export function encodeJobsCursor(cursor: JobsCursor): string {
  return Buffer.from(JSON.stringify([cursor.createdAt.toISOString(), cursor.id]), 'utf8').toString(
    'base64url',
  );
}

export function decodeJobsCursor(value: string): JobsCursor | null {
  try {
    const parsed = cursorPayload.safeParse(
      JSON.parse(Buffer.from(value, 'base64url').toString('utf8')),
    );
    if (!parsed.success) return null;
    return { createdAt: new Date(parsed.data[0]), id: parsed.data[1] };
  } catch {
    return null;
  }
}

const booleanParam = z.enum(['true', 'false']).transform((value) => value === 'true');

// 쉼표 구분 배열(08 1.2).
const jobTypesParam = z
  .string()
  .transform((value) => value.split(',').filter((item) => item !== ''))
  .pipe(z.array(z.enum(JOB_TYPES)).min(1));

const cursorParam = z.string().transform((value, ctx) => {
  const cursor = decodeJobsCursor(value);
  if (cursor === null) {
    ctx.addIssue({ code: 'custom', message: '커서 형식이 올바르지 않습니다.' });
    return z.NEVER;
  }
  return cursor;
});

export const listJobsQuerySchema = z.strictObject({
  active: booleanParam.optional(),
  type: jobTypesParam.optional(),
  limit: z.coerce.number().int().min(1).max(JOBS_PAGE_LIMIT_MAX).default(JOBS_PAGE_LIMIT_DEFAULT),
  cursor: cursorParam.optional(),
});

export type ListJobsQuery = z.output<typeof listJobsQuerySchema>;
