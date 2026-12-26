/**
 * 요청으로 받는 Firestore 문서 ID의 형식. 경로(PathIdGuard)·본문·쿼리가 함께 쓴다. 자동 ID, UUID, 해시, 시드 ID가
 * 모두 여기에 든다. `/`가 들어가면 문서 경로가 달라지고, `__이름__`은 Firestore가 예약해 문서 ID로 받지 않는다.
 */
export const DOCUMENT_ID_PATTERN = /^(?!__.*__$)[A-Za-z0-9_-]{1,128}$/;
export const DOCUMENT_ID_MESSAGE = '식별자 형식이 올바르지 않습니다.';
