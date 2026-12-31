// RFC 8785(JCS) 정규 JSON 직렬화. 입력 해시(07 5.4 `input_hash`, 06 FR-470)처럼 같은 값이 항상 같은 문자열이
// 되어야 하는 곳에 쓴다. 객체 키는 UTF-16 코드 단위 순서로 정렬하고, 문자열·숫자는 ECMAScript JSON.stringify
// 표기(JCS 3.2.2가 그대로 채택)를 쓴다. 순수 함수라 클라이언트에서도 쓸 수 있다(01 3.3 lib-pure).
export type CanonicalJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly CanonicalJsonValue[]
  | { readonly [key: string]: CanonicalJsonValue };

export function canonicalJson(value: CanonicalJsonValue): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value))
      throw new TypeError('canonicalJson: 유한한 숫자만 직렬화할 수 있음');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${(value as readonly CanonicalJsonValue[]).map(canonicalJson).join(',')}]`;
  }
  const record = value as Readonly<Record<string, CanonicalJsonValue>>;
  const entries = Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key] as CanonicalJsonValue)}`);
  return `{${entries.join(',')}}`;
}
