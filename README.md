# NoWrite

AI가 웹소설 기획 문서 6종과 회차 본문을 만들고, 사람 승인과 저작권 게이트를 거쳐 확정하는 개인용 집필 도구다.

## 시작하기

개발 환경 구성은 [`docs/setup.md`](docs/setup.md)를 따른다. Node.js·pnpm·Docker 설치부터 테스트 실행까지 10단계와 문제 해결 항목이 있고, API 키 없이(fake 공급자) 실행하는 방법도 적혀 있다.

## 문서 위치

- [`spec/`](spec/): 명세 원본(개요·아키텍처·상태 머신·요구사항·설계·NFR·테스트 계획·로드맵)
- [`decisions.md`](decisions.md): 결정 기록(D-xx)
- [`CLAUDE.md`](CLAUDE.md): 작업 흐름(`task/` 상태 폴더, 브랜치·커밋 규칙, 완료 판정) 요약
- [`task/`](task/): 작업 단위 파일(`backlog/`·`open/`·`in-progress/`·`close/`)
