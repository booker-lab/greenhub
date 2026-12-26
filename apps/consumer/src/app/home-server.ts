import { resolveHomeStoreId } from '@/components/home-store-selection';
import type { PublicSaleRound } from '@/hooks/useSaleRounds';
import { getApiBaseUrl } from '@/lib/api-base-url';
import { pickHomeFeature } from '@/lib/round-items';
import { isRoundFull } from '@/lib/round-schedule-label';
import { selectOrderableRound } from '@/lib/structured-data';

// 매장이 바뀌는 일은 드물고, 단서가 틀려도 미리 조회가 한 번 헛도는 것뿐이라 10분 캐시한다.
const HOME_HINT_REVALIDATE_SECONDS = 600;
// 큰 사진은 회차·품절에 따라 바뀌므로 홈을 다시 만드는 주기(HeroBanner)와 같게 짧게 캐시한다.
const HOME_PHOTO_REVALIDATE_SECONDS = 60;
// 단서는 브라우저가 상품 목록을 받기 전에 와야 쓸모가 있으므로 오래 기다리지 않는다.
const HOME_HINT_TIMEOUT_MS = 1500;

function readStoreIds(payload: unknown): Array<{ storeId: string }> | null {
  const list = Array.isArray(payload)
    ? payload
    : typeof payload === 'object' && payload !== null && 'items' in payload
      ? payload.items
      : null;
  if (!Array.isArray(list)) return null;
  return list.map((product: unknown) => {
    const storeId =
      typeof product === 'object' && product !== null && 'storeId' in product
        ? product.storeId
        : null;
    return { storeId: typeof storeId === 'string' ? storeId : '' };
  });
}

/**
 * 홈 첫 화면이 판매 방식·회차를 상품 목록과 함께 조회하도록, 활성 상품이 한 매장 것뿐이면 그 storeId를 알려 준다.
 * 10분 캐시 값이라 화면 판정에는 쓰지 않고 미리 조회 단서로만 쓴다. 못 읽거나 매장이 여럿이면 null.
 */
export async function loadHomeStoreHint(): Promise<string | null> {
  try {
    const response = await fetch(`${getApiBaseUrl()}/products?isActive=true`, {
      next: { revalidate: HOME_HINT_REVALIDATE_SECONDS },
      signal: AbortSignal.timeout(HOME_HINT_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const products = readStoreIds(await response.json());
    return products ? resolveHomeStoreId(products) : null;
  } catch {
    return null;
  }
}

/**
 * 홈 맨 위 큰 사진의 주소. 회차를 불러오는 동안의 자리(HomeSkeleton)에 이 사진을 먼저 보인다.
 * 회차와 대표 상품은 화면(useSaleRounds·pickHomeFeature)과 같은 규칙으로 고른다. 화면의 회차·문구는 브라우저가 새로 읽은
 * 값으로만 그리므로, 그사이 대표 상품이 바뀌었으면 사진도 그때 바뀐다. 못 읽거나 사진이 없으면 null.
 */
export async function loadHomeHeroPhoto(now: Date = new Date()): Promise<string | null> {
  const storeId = await loadHomeStoreHint();
  if (!storeId) return null;
  try {
    const response = await fetch(
      `${getApiBaseUrl()}/stores/${encodeURIComponent(storeId)}/sale-rounds/public?include=items&past=3`,
      {
        next: { revalidate: HOME_PHOTO_REVALIDATE_SECONDS },
        signal: AbortSignal.timeout(HOME_HINT_TIMEOUT_MS),
      },
    );
    if (!response.ok) return null;
    const { items: rounds } = (await response.json()) as { items: PublicSaleRound[] };
    const round =
      selectOrderableRound(
        rounds.filter(({ status }) => status === 'OPEN'),
        now,
      ) ??
      rounds.find((candidate) => isRoundFull(candidate, now.getTime())) ??
      selectOrderableRound(rounds, now);
    return pickHomeFeature(round)?.imageUrl ?? null;
  } catch {
    return null;
  }
}
