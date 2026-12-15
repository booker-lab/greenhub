/**
 * 타입 없는 값(Firestore 문서 필드, 외부 응답, 오류 코드)을 문자열로 읽는다.
 *
 * 문자열·숫자·불리언·bigint는 `String(value)`와 같은 결과를 돌려준다. 그 밖의 값(없음, 객체, 배열,
 * 함수, 심벌)은 `fallback`을 돌려준다. `String(value ?? fallback)`과 달리 객체가 `[object Object]`로
 * 바뀌어 저장·발송·로그에 섞이지 않는다.
 */
export function textField(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  return fallback;
}
