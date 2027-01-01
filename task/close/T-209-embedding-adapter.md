---
id: T-209
title: 임베딩 어댑터·J11
milestone: M2
size: M
depends_on: [T-201, T-102, T-103, T-109]
refs: [NFR-802]
branch: feat/T-209-embedding-adapter
---

## 목표
맥락 발췌와 설정 유사 후보 탐색에 쓸 임베딩을 외부 전송 없이 만들도록 `EmbeddingProvider` 어댑터와 임베딩 색인 작업 J11을 만든다.

## 범위
- 포함:
  - `EmbeddingProvider`: local-e5·fake·voyage 구현
  - 청크 600자(D-100)
  - HNSW 인덱스
  - 차원 384 검사
- 제외:
  - 텍스트 shingle 색인 J10은 T-305
  - pgvector 후보 탐색 사용은 T-304
  - J11 성능 실측은 T-609

## 완료 조건
- [x] 통합: 문서 승인 → `document_chunks` 생성
- [x] `EMBEDDING_MODEL` 차원 불일치 시 워커 시작 실패
- [x] 기본 구현의 외부 네트워크 호출 0(NFR-802)
- [x] 착수 시 외부 확인 X-05(임베딩 모델 라이선스)를 확인하고 결과를 작업 기록에 남김(15 7.2)
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.2 T-209, 4.4 P-4, 7.2 X-05
- spec/design/09-jobs-llm-pipeline.md 1.11, 12.3
- spec/design/07-data-model.md 5.7, 5.12
- spec/01-architecture.md 6.3, ADR-07
- spec/12-nfr.md 9.1
- decisions.md D-22, D-100

## 작업 기록
- 2027-01-01 시작·완료(D-730). X-05: `Xenova/multilingual-e5-small`은 `intfloat/multilingual-e5-small`(MIT)의 ONNX 변환본이라 상용 사용 제약 없음, 기본값 유지. T-304를 `open/`으로 옮김, T-403은 T-402 대기로 `backlog/`. / PR #38 / 머지 커밋 ca2e397
