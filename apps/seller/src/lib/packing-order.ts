import type { RoundPackingRow } from '@greenhub/shared';

// 포장 목록을 늘어놓는 순서. 주소순은 기사 앱의 처음 배송 순서(apps/driver/src/lib/delivery-order.ts,
// address-parts.ts)와 같은 규칙이라 싣는 순서와 배송 순서가 맞는다. 앱 간 import를 하지 않아 규칙을 옮겨 적었고,
// 두 앱의 순서가 같은지는 packing-order.test.ts가 확인한다.

export type PackingSort = 'number' | 'address';

const SORT_PARAM = 'sort';

/** 주문 상세를 보고 돌아와도 고른 순서가 남도록 주소(`?sort=address`)에 둔다. */
export const readPackingSort = (search: string): PackingSort =>
  new URLSearchParams(search).get(SORT_PARAM) === 'address' ? 'address' : 'number';

export const packingSortUrl = (pathname: string, sort: PackingSort): string =>
  sort === 'address' ? `${pathname}?${SORT_PARAM}=address` : pathname;

type AddressRow = Pick<RoundPackingRow, 'address' | 'addressLabel'>;

const collator = new Intl.Collator('ko', { numeric: true });
const SHORT_PROVINCES = new Set(
  '서울 부산 대구 인천 광주 대전 울산 세종 경기 강원 충북 충남 전북 전남 경북 경남 제주'.split(' '),
);
const PROVINCE_WORD = /(?:특별시|광역시|특별자치시|도)$/;

/** 주소를 견주는 낱말들(시·군·구 → 동·도로명 → 번지 → 동·호수). 시·도는 줄여 쓰기도 해서 뺀다. */
function addressWords({ address, addressLabel }: AddressRow): string[] {
  const base = address?.trim();
  if (!base) return [];
  // 동·호수가 없는 주문은 addressLabel이 기본 주소다.
  const detail = addressLabel && addressLabel !== base ? addressLabel : '';
  const words = `${base} ${detail}`.trim().split(/\s+/);
  return SHORT_PROVINCES.has(words[0]) || PROVINCE_WORD.test(words[0]) ? words.slice(1) : words;
}

function compareWords(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return b.length - a.length;
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    const order = collator.compare(a[index], b[index]);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

/** 서버가 준 순서(주문번호순)를 그대로 쓰거나 주소순으로 놓는다. 주소가 없는 주문은 맨 뒤다. */
export function sortPackingRows<T extends AddressRow>(rows: readonly T[], sort: PackingSort): T[] {
  if (sort === 'number') return [...rows];
  return rows
    .map((row) => ({ row, words: addressWords(row) }))
    .sort((a, b) => compareWords(a.words, b.words))
    .map(({ row }) => row);
}
