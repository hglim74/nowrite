-- docker/postgres/init.sql (POSTGRES_USER=nowrite 슈퍼유저로 최초 1회 실행)
CREATE ROLE nowrite_owner LOGIN PASSWORD 'nowrite_owner';   -- DDL·마이그레이션 전용(D-174)
CREATE ROLE nowrite_app   LOGIN PASSWORD 'nowrite_app';     -- 웹·워커 DML 전용(D-174)
ALTER DATABASE nowrite OWNER TO nowrite_owner;
CREATE DATABASE nowrite_test OWNER nowrite_owner;
\c nowrite
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
ALTER SCHEMA public OWNER TO nowrite_owner;
GRANT USAGE ON SCHEMA public TO nowrite_app;
ALTER DEFAULT PRIVILEGES FOR ROLE nowrite_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO nowrite_app;
ALTER DEFAULT PRIVILEGES FOR ROLE nowrite_owner IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO nowrite_app;
\c nowrite_test
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
ALTER SCHEMA public OWNER TO nowrite_owner;
GRANT USAGE ON SCHEMA public TO nowrite_app;
ALTER DEFAULT PRIVILEGES FOR ROLE nowrite_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO nowrite_app;
ALTER DEFAULT PRIVILEGES FOR ROLE nowrite_owner IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO nowrite_app;
