// 외부 전송 고지 문구(12-nfr 9.2, NFR-801). 문구를 바꾸면 `privacyNoticeVersion`을 바꾼다.
// 동의 기록은 저장하지 않는다(표시만, D-176).

// X-04(15 7.2): 2027-01-01 Anthropic 상용 약관·API 데이터 보존 문서를 확인해 학습 미사용 문장과 약관 링크를 더했다(D-731).
export const privacyNoticeVersion = '2027-01-01';

export const PRIVACY_NOTICE_SUMMARY =
  '생성·검사를 위해 작품 설정과 원고가 Anthropic Claude API로 전송됩니다. 고유명사 충돌 검사는 이름만 웹 검색에 사용합니다. 자세한 내용은 설정 > 데이터 처리에서 확인하세요.';

// 보존 기간은 약관 개정으로 바뀔 수 있어 문구에 숫자를 적지 않고 약관을 가리킨다(15 7.2 X-04 대체 방안).
export const PRIVACY_NOTICE_PROVIDER_TERMS =
  'Anthropic은 상용 약관에 따라 API로 받은 내용을 모델 학습에 쓰지 않으며, 보존 기간 등은 공급자 약관에 따릅니다.';

export const PRIVACY_PROVIDER_TERMS_URL = 'https://www.anthropic.com/legal/commercial-terms';

// 설정 > 데이터 처리 전문(12-nfr 9.1 표, 9.2 ②③). Voyage 행은 `EMBEDDING_PROVIDER=voyage`일 때만 보인다.
export interface PrivacyTransferRow {
  recipient: string;
  sends: string;
  jobs: string;
  notSent: string;
}

export const PRIVACY_TRANSFER_ROWS: readonly PrivacyTransferRow[] = [
  {
    recipient: 'Anthropic Claude API(Messages)',
    sends:
      '프로젝트 설정(장르·키워드·금지 요소·기획 메모), 승인·작성 중 기획 문서, 비트, 직전 2~3화 원문·요약·상태 기록, 지시문, 검사 대상 텍스트',
    jobs: '생성·검사 작업',
    notSent: '로그인 ID·비밀번호·세션, 다른 사용자 데이터(없음)',
  },
  {
    recipient: 'Anthropic web_search 서버 도구(Anthropic이 검색 수행)',
    sends: '고유명사 1개를 넣은 고정 질의 형식과 고정 검색 지시',
    jobs: '고유명사 충돌 검사',
    notSent: '원고 문장',
  },
  {
    recipient: '임베딩 — 기본 로컬 모델',
    sends: '없음(워커 내부 계산)',
    jobs: '임베딩 색인',
    notSent: '—',
  },
  {
    recipient: '외부 표절 검사',
    sends: '없음',
    jobs: '—',
    notSent: '—',
  },
  {
    recipient: '알림 웹훅(선택)',
    sends: '알림 문구(작업 종류·오류 코드·프로젝트 ID, 원고·제목 미포함)',
    jobs: '운영 알림',
    notSent: '원고·프로젝트 제목',
  },
];

export const PRIVACY_VOYAGE_ROW: PrivacyTransferRow = {
  recipient: '임베딩 — Voyage AI',
  sends: '승인 문서·확정 회차 청크(600자 이하)',
  jobs: '임베딩 색인',
  notSent: '그 밖의 원고·설정',
};
