// 어드민 목록 거르기를 주소에 남기는 규칙 — 순수 함수(vitest에서 '@/' alias 없이 검증한다).
// 주소에는 상태·탭·기간·가게 id만 남긴다. 사람 이름·전화·주문 검색어 같은 개인정보는 넣지 않는다
// (주소는 브라우저 기록과 접속 기록에 남는다).

const STORE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** `?store=` 가게 문서 id. 모양이 다르면 전체 가게('')로 읽는다. */
export function readStoreParam(params: URLSearchParams): string {
  const store = params.get('store') ?? '';
  return STORE_ID.test(store) ? store : '';
}

/** `YYYY-MM-DD` 날짜. 모양이 다르거나 없는 날짜면 비운다. */
export function readDateParam(params: URLSearchParams, key: string): string {
  const value = params.get(key) ?? '';
  if (!DATE.test(value)) return '';
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? value : '';
}

/**
 * 거르기를 담은 주소. 기본값은 주소에서 빼고, 거르기가 아닌 다른 값은 그대로 둔다.
 * defaults는 빈 주소를 읽은 값이라 화면마다 따로 적지 않는다.
 */
export function buildFilterUrl<T extends Record<string, string>>(
  pathname: string,
  search: string,
  filters: T,
  defaults: T,
): string {
  const params = new URLSearchParams(search);
  for (const [key, value] of Object.entries(filters)) {
    if (value === defaults[key]) params.delete(key);
    else params.set(key, value);
  }
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}
