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
