// 큐 정의(01 4장, 01 2.4, 09 2.1). 작업 등록(`enqueue`·`createJobRow`·`dispatchJobs`)은 T-109가 이 파일에 더한다.
export const QUEUE_NAMES = ['generation', 'check', 'maintenance'] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];
