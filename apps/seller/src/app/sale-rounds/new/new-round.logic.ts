import type {
  Product,
  SaleRound,
  SaleRoundDeliveryRegion,
  SaleRoundItem,
  SaleRoundLimits,
  SaleRoundSchedule,
} from '@greenhub/shared';
import type { SellerSaleRound } from '@/hooks/useSaleRounds';
import { formatDayTime, isRoundCancelling } from '../../../lib/today-stage';

// 새 회차 기본값은 MVP 회차 직배송 계약을 따른다.
// - 주문 마감: 일요일 24:00(월요일 00:00) KST, 경매: 월요일 08:00(양재 공판장 난 경매 월·목 08:00), 배송: 화요일 07:00~11:00(겨울 새벽에 문 앞에 두면 꽃이 상한다)
// - 주문 시작: 마감 주 목요일 10:00 KST
// - 첫 두 회차 한도: 배송지 15곳, 판매 수량 30개 (운영 runbook §10)
// - 배송 지역: 경기도 이천시 (주문 주소 검증은 deliveryRegion.city 기준)
export const NEW_ROUND_ID = 'new';

export const DEFAULT_DELIVERY_REGION: SaleRoundDeliveryRegion = {
  id: 'icheon',
  label: '경기도 이천시',
  province: '경기도',
  city: '이천시',
  enabled: true,
};

export const DEFAULT_ROUND_LIMITS: SaleRoundLimits = {
  maxDeliveryAddresses: 15,
  maxItemQuantity: 30,
};

export const DEFAULT_ITEM_SALE_LIMIT = 10;

const HOUR_MS = 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * HOUR_MS;
const KST_OFFSET_MS = 9 * HOUR_MS;
// 주문 시작이 너무 임박하면 검수·예약할 시간이 없으므로 다음 주기로 넘긴다.
const MIN_LEAD_BEFORE_OPEN_MS = HOUR_MS;
// 마감(월 00:00) 기준 3일 14시간 전 = 목요일 10:00 KST
const DEFAULT_OPEN_BEFORE_CLOSE_MS = (3 * 24 + 14) * HOUR_MS;

/** now 이후 첫 주기의 회차 일정을 KST 규칙으로 계산한다. */
export function nextRoundSchedule(now: Date): SaleRoundSchedule {
  const nowKst = new Date(now.getTime() + KST_OFFSET_MS);
  const dayOfWeek = nowKst.getUTCDay(); // 0=일 … 6=토 (KST 기준)
  const daysUntilMonday = (8 - dayOfWeek) % 7 || 7;
  const mondayKstMidnightUtcMs =
    Date.UTC(nowKst.getUTCFullYear(), nowKst.getUTCMonth(), nowKst.getUTCDate() + daysUntilMonday) -
    KST_OFFSET_MS;

  let closeMs = mondayKstMidnightUtcMs;
  if (closeMs - DEFAULT_OPEN_BEFORE_CLOSE_MS <= now.getTime() + MIN_LEAD_BEFORE_OPEN_MS) {
    closeMs += WEEK_MS;
  }

  return {
    orderOpenAt: new Date(closeMs - DEFAULT_OPEN_BEFORE_CLOSE_MS).toISOString(),
    orderCloseAt: new Date(closeMs).toISOString(),
    auctionAt: new Date(closeMs + 8 * HOUR_MS).toISOString(),
    deliveryStartAt: new Date(closeMs + 31 * HOUR_MS).toISOString(),
    deliveryEndAt: new Date(closeMs + 35 * HOUR_MS).toISOString(),
    timezone: 'Asia/Seoul',
  };
}

/** 주문을 한 주 넘게 받은 회차. 주문 기간까지 그대로 옮기면 매주 열 수 없어 한 주를 건너뛰게 된다. */
export function hasLongOrderPeriod(
  schedule: Pick<SaleRoundSchedule, 'orderOpenAt' | 'orderCloseAt'>,
): boolean {
  return Date.parse(schedule.orderCloseAt) - Date.parse(schedule.orderOpenAt) > WEEK_MS;
}

/**
 * 지난 회차 일정을 요일과 시각 그대로 다음 주기로 옮긴다. 주문을 한 주 넘게 받은 회차는 마감·경매·배송만
 * 그대로 옮기고 주문 시작은 기본 회차처럼 마감 3일 14시간 전으로 잡는다. 한 주씩 옮기고, 주문 시작이 이미 지났거나 임박한
 * 주기는 건너뛴다. 한국에는 서머타임이 없어 한 주를 더하면 한국 시간의 요일과 시각이 그대로다.
 */
export function nextCycleSchedule(source: SaleRoundSchedule, now: Date): SaleRoundSchedule {
  const orderOpenAt = hasLongOrderPeriod(source)
    ? new Date(Date.parse(source.orderCloseAt) - DEFAULT_OPEN_BEFORE_CLOSE_MS).toISOString()
    : source.orderOpenAt;
  const lateBy = now.getTime() + MIN_LEAD_BEFORE_OPEN_MS - Date.parse(orderOpenAt);
  const weeks = Math.max(1, Math.floor(lateBy / WEEK_MS) + 1);
  const move = (value: string) => new Date(Date.parse(value) + weeks * WEEK_MS).toISOString();
  return {
    orderOpenAt: move(orderOpenAt),
    orderCloseAt: move(source.orderCloseAt),
    auctionAt: move(source.auctionAt),
    deliveryStartAt: move(source.deliveryStartAt),
    deliveryEndAt: move(source.deliveryEndAt),
    timezone: 'Asia/Seoul',
  };
}

/** 주문 시작을 지난 회차와 다르게 잡았을 때 그 까닭과 날짜. 그대로 옮겼으면 null. */
export function describeShortenedOrderPeriod(
  source: SaleRoundSchedule,
  nextOrderOpenAt: string,
): string | null {
  if (!hasLongOrderPeriod(source)) return null;
  return `지난 회차는 주문을 한 주 넘게 받았어요. 이번에는 ${formatDayTime(nextOrderOpenAt)}부터 받게 채웠어요.`;
}

/** 배송일 기준 회차 이름. 예) "10월 6일 배송 회차" */
export function defaultRoundName(schedule: SaleRoundSchedule): string {
  const deliveryKst = new Date(new Date(schedule.deliveryStartAt).getTime() + KST_OFFSET_MS);
  return `${deliveryKst.getUTCMonth() + 1}월 ${deliveryKst.getUTCDate()}일 배송 회차`;
}

/** 회차에 넣어 팔 수 있는 상품. 비활성 상품과 공동구매 상품은 넣지 않는다. */
const isSellable = (product: Product) =>
  product.saleType === 'normal' && product.isActive !== false;

/** 회차 상품 기본값: 활성 일반 판매 상품을 현재 가격으로 넣는다. 공동구매 상품은 제외한다. */
export function defaultRoundItems(
  products: readonly Product[],
  storeId: string,
  limits: SaleRoundLimits,
  nowIso: string,
): SaleRoundItem[] {
  const saleLimitQuantity = Math.min(DEFAULT_ITEM_SALE_LIMIT, limits.maxItemQuantity);
  return products
    .filter(isSellable)
    .filter((product) => Number.isSafeInteger(product.price) && product.price > 0)
    .map((product, index) => ({
      id: `${NEW_ROUND_ID}-${product.id}`,
      roundId: NEW_ROUND_ID,
      storeId,
      productId: product.id,
      productNameSnapshot: product.name,
      productImageUrlSnapshot: product.images?.[0] ?? null,
      roundPrice: product.price,
      saleLimitQuantity,
      reservedQuantity: 0,
      orderedQuantity: 0,
      displayOrder: index,
      status: 'ACTIVE',
      createdAt: nowIso,
      updatedAt: nowIso,
    }));
}

/** 새 회차 양식에 넘길 저장 전 회차. 저장하면 서버가 DRAFT로 생성한다. */
export function buildNewRoundTemplate(
  products: readonly Product[],
  storeId: string,
  now: Date,
): SellerSaleRound {
  const nowIso = now.toISOString();
  const schedule = nextRoundSchedule(now);
  const limits = { ...DEFAULT_ROUND_LIMITS };
  return {
    id: NEW_ROUND_ID,
    storeId,
    name: defaultRoundName(schedule),
    status: 'DRAFT',
    closeReason: null,
    cancellation: null,
    schedule,
    deliveryRegion: { ...DEFAULT_DELIVERY_REGION },
    limits,
    counters: {
      reservedDeliveryAddresses: 0,
      reservedItemQuantity: 0,
      orderedDeliveryAddresses: 0,
      orderedItemQuantity: 0,
      heldOrderCount: 0,
    },
    carrotLandingUrl: null,
    cancelledAt: null,
    completedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    items: defaultRoundItems(products, storeId, limits, nowIso),
  };
}

/**
 * 새 회차의 본보기로 쓸 회차. 배송이 가장 늦은 회차를 써야 그다음 주기가 이미 잡힌 회차와 겹치지 않는다.
 * 취소했거나 취소 중인 회차, 만들다 만 회차는 쓰지 않는다.
 */
export function pickRepeatSource<T extends Pick<SaleRound, 'status' | 'cancellation' | 'schedule'>>(
  rounds: readonly T[],
): T | null {
  const delivery = (round: T) => Date.parse(round.schedule.deliveryStartAt);
  return rounds
    .filter(
      (round) =>
        round.status !== 'DRAFT' && round.status !== 'CANCELLED' && !isRoundCancelling(round),
    )
    .reduce<T | null>(
      (latest, round) => (!latest || delivery(round) > delivery(latest) ? round : latest),
      null,
    );
}

export interface RepeatRoundTemplate {
  round: SellerSaleRound;
  /** 지금 팔 수 없어 뺀 상품의 이름. */
  removedNames: string[];
}

/** 지난 회차의 요일·시각, 상품, 가격, 수량, 한도를 다음 주기로 옮긴 새 회차. 한마디는 비운다. */
export function buildRepeatRoundTemplate(
  source: SellerSaleRound,
  products: readonly Product[],
  storeId: string,
  now: Date,
): RepeatRoundTemplate {
  const nowIso = now.toISOString();
  const schedule = nextCycleSchedule(source.schedule, now);
  const sellable = new Map(
    products.filter(isSellable).map((product) => [product.id, product] as const),
  );
  const sourceItems = [...source.items].sort((a, b) => a.displayOrder - b.displayOrder);
  const kept = sourceItems.flatMap((item) => {
    const product = sellable.get(item.productId);
    return product ? [{ item, product }] : [];
  });
  return {
    round: {
      ...buildNewRoundTemplate([], storeId, now),
      name: defaultRoundName(schedule),
      schedule,
      deliveryRegion: { ...source.deliveryRegion },
      limits: { ...source.limits },
      items: kept.map(({ item, product }, index) => ({
        id: `${NEW_ROUND_ID}-${product.id}`,
        roundId: NEW_ROUND_ID,
        storeId,
        productId: product.id,
        productNameSnapshot: product.name,
        productImageUrlSnapshot: product.images?.[0] ?? null,
        roundPrice: item.roundPrice,
        saleLimitQuantity: item.saleLimitQuantity,
        reservedQuantity: 0,
        orderedQuantity: 0,
        displayOrder: index,
        status: 'ACTIVE',
        createdAt: nowIso,
        updatedAt: nowIso,
      })),
    },
    removedNames: sourceItems
      .filter((item) => !sellable.has(item.productId))
      .map((item) => item.productNameSnapshot),
  };
}
