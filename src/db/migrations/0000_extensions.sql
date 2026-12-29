-- 확장 확인(07 1.5·12.3, D-278). vector는 init.sql(슈퍼유저)이 만든다. 없으면 owner 계정 권한 오류로 실패한다.
CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;
