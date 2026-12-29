// lint:deps 회귀 테스트용 예제(D-321). 위반: app-no-db
import { db } from '../db/client';

export const page = db;
