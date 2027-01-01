import type { Product, SaleRound, SaleRoundSchedule, SaleRoundStatus } from '@greenhub/shared';
import type { SellerSaleRound } from '@/hooks/useSaleRounds';
import { formatDayTime, isRoundCancelling, type TodayStage } from '../../../lib/today-stage';
import type { RoundFormCarrotLinks } from './RoundForm';
import { hasStoredRoundEdits, roundDraftStorageKey } from './RoundForm.draft';

const SAFE_IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const CONSUMER_ORIGIN = 'https://greenlove.co.kr';

export interface RoundPageData {
  products: Product[];
  carrotLinks: RoundFormCarrotLinks;
}

export type RoundAction = 'schedule' | 'close' | 'complete';

/** 회차 완료 확인창 문구. 회차 상세와 오늘 화면이 같은 확인을 거친다. */
export const ROUND_COMPLETE_CONFIRM = {
  title: '회차 배송 완료',
  message: '미완료 또는 배송 보류 주문이 없는지 서버에서 다시 확인한 뒤 회차를 완료합니다.',
  confirmLabel: '완료 확인',
} as const;

export function readSafeRoundId(value: unknown): string | null {
  return typeof value === 'string' && SAFE_IDENTIFIER_PATTERN.test(value) ? value : null;
}

export function getRoundAction(status: SaleRoundStatus): RoundAction | null {
  if (status === 'DRAFT') return 'schedule';
  if (status === 'OPEN') return 'close';
  if (status === 'CLOSED') return 'complete';
  return null;
}

/** 주문 시작 시각이 지났는지. 서버는 주문 시작이 지난 판매 예정 회차를 바로 연다. */
export function opensOnSchedule(round: Pick<SaleRound, 'schedule'>, nowMs: number): boolean {
  return Date.parse(round.schedule.orderOpenAt) <= nowMs;
}

/**
 * 예약한 뒤의 안내. 예약하는 사이 주문 시작이 지난 회차는 서버가 바로 열거나 마감하므로 다시 읽은 상태로 말한다.
 * null은 예약은 됐지만 그 뒤 상태를 읽지 못한 것이다.
 */
export function scheduledMessage(status: SaleRoundStatus | null): string {
  switch (status) {
    case null:
      return '회차를 예약했습니다. 주문이 열렸는지는 확인하지 못했으니 새로고침해서 확인해 주세요.';
    case 'OPEN':
      return '회차 주문을 바로 열었습니다.';
    case 'CLOSED':
      return '주문 마감 시각이 지나 회차가 바로 마감됐습니다.';
    default:
      return '회차를 판매 예정으로 예약했습니다.';
  }
}

/** 서버는 작성 중·판매 예정이고 취소가 걸리지 않은 회차만 수정을 받는다. 그 밖에는 읽기 전용. */
export function isRoundEditable(round: Pick<SaleRound, 'status' | 'cancellation'>): boolean {
  return (round.status === 'DRAFT' || round.status === 'SCHEDULED') && round.cancellation == null;
}

/**
 * 조용히 다시 읽은 회차를 화면에 반영한다. 편집 화면은 회차가 바뀌면 입력을 처음부터 다시 채우므로,
 * 고칠 수 있는 회차가 그대로면 이전 값을 유지해 저장 안내 등이 사라지지 않게 한다.
 * 주문을 받는 회차는 수량이 늘 바뀔 수 있어 새 값으로 바꾼다.
 */
export function applyQuietRefresh(
  current: SellerSaleRound | null,
  latest: SellerSaleRound,
): SellerSaleRound {
  const unchanged =
    current !== null &&
    isRoundEditable(current) &&
    current.status === latest.status &&
    current.updatedAt === latest.updatedAt;
  return unchanged ? current : latest;
}

/**
 * 예약·취소를 보내기 전에 저장하지 않은 입력이 있는지 본다. 상태가 바뀌면 updatedAt도 바뀌어 고치던 입력이 버려지고,
 * 예약은 저장된 예전 가격·수량으로 된다. 편집할 수 없는 회차(판매 중 등)는 버릴 입력이 없다.
 */
export function hasUnsavedRoundEdits(input: {
  round: SellerSaleRound;
  /** 폼이 알린 값. 폼이 화면에 없으면 null — 이 기기에 남은 임시저장으로 본다. */
  formUnsaved: boolean | null;
  readStored: (key: string) => string | null;
  now: Date;
}): boolean {
  const { round, formUnsaved, readStored, now } = input;
  if (!isRoundEditable(round)) return false;
  if (formUnsaved !== null) return formUnsaved;
  return hasStoredRoundEdits(round, readStored(roundDraftStorageKey(round.storeId, round.id)), now);
}

const SCHEDULE_LABEL = [
  ['orderOpenAt', '주문 시작'],
  ['orderCloseAt', '주문 마감'],
  ['auctionAt', '경매 시각'],
  ['deliveryStartAt', '배송 시작'],
  ['deliveryEndAt', '배송 종료'],
] as const;

/**
 * 이미 지난 일정이 있으면 무엇이 지났는지 알리는 문장, 없으면 null.
 * 서버는 지난 일정의 예약을 받고 바로 주문을 열거나 마감하므로 화면이 보내기 전에 막는다.
 */
export function findPastSchedule(schedule: SaleRoundSchedule, nowMs: number): string | null {
  const past = SCHEDULE_LABEL.filter(([key]) => Date.parse(schedule[key]) <= nowMs).map(
    ([key, label]) => `${label}(${formatDayTime(schedule[key])})`,
  );
  return past.length > 0
    ? `${past.join(', ')}이 이미 지났어요. 일정을 고쳐 저장한 뒤 예약해 주세요.`
    : null;
}

/** 서버가 취소를 받는 회차 상태(sale-round-state.contract assertStatusTransition). */
const ROUND_CANCELLABLE_STATUSES: readonly SaleRoundStatus[] = [
  'DRAFT',
  'SCHEDULED',
  'OPEN',
  'CLOSED',
];

export type RoundCancellationProgress = 'NONE' | 'RUNNING' | 'STUCK';

/**
 * 회차 취소 진행 상태. 서버는 취소 작업자에게 5분 lease를 주고 주문마다 갱신한다.
 * - RUNNING: lease가 살아 있는 CANCELLING — 다른 요청은 서버가 거부한다.
 * - STUCK: LOCAL_FAILED 또는 lease가 끝난 CANCELLING — 같은 취소 요청으로 이어서 진행한다
 *   (서버가 남은 주문만 처리하고, 이미 환불된 주문은 다시 환불하지 않는다).
 */
export function resolveRoundCancellationProgress(
  round: Pick<SaleRound, 'status' | 'cancellation'>,
  nowMs: number,
): RoundCancellationProgress {
  const cancellation = round.cancellation;
  if (round.status === 'CANCELLED' || !cancellation || cancellation.status === 'COMPLETED') {
    return 'NONE';
  }
  if (cancellation.status === 'LOCAL_FAILED') return 'STUCK';
  const leaseExpiresAt = Date.parse(cancellation.leaseExpiresAt ?? '');
  return Number.isFinite(leaseExpiresAt) && leaseExpiresAt > nowMs ? 'RUNNING' : 'STUCK';
}

/** 회차 목록 카드의 문제 상자에 쓸 말. 회차 취소가 멈췄으면 그 말이 제목이고, 배송 보류는 있을 때만 아래 줄에 쓴다. */
export function describeRoundAttention(
  round: Pick<SaleRound, 'status' | 'cancellation' | 'counters'>,
  nowMs: number,
): { title: string; detail: string | null; cancellationStuck: boolean } {
  const heldOrderCount = round.counters.heldOrderCount;
  const heldOrders = `배송 보류 ${heldOrderCount.toLocaleString()}건`;
  if (resolveRoundCancellationProgress(round, nowMs) !== 'STUCK') {
    return { title: heldOrders, detail: null, cancellationStuck: false };
  }
  return {
    title: '회차 취소가 끝나지 않았어요',
    detail: heldOrderCount > 0 ? heldOrders : null,
    cancellationStuck: true,
  };
}

/** 회차 취소 버튼 — 관리자 계정만 본다(사용자 결정). 멈춘 취소는 "다시 진행"으로 보인다. */
export function resolveRoundCancelAction(
  round: Pick<SaleRound, 'status' | 'cancellation'>,
  role: string | null | undefined,
  nowMs: number,
): 'cancel' | 'resume' | null {
  if (role !== 'admin' || !ROUND_CANCELLABLE_STATUSES.includes(round.status)) return null;
  const progress = resolveRoundCancellationProgress(round, nowMs);
  if (progress === 'RUNNING') return null;
  return progress === 'STUCK' ? 'resume' : 'cancel';
}

/** 회차 이름을 그대로 입력해야 취소를 보낸다(앞뒤 공백만 무시). */
export function isRoundCancelConfirmationValid(input: string, roundName: string): boolean {
  const expected = roundName.trim();
  return expected.length > 0 && input.trim() === expected;
}

function isSafeProductId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_IDENTIFIER_PATTERN.test(value);
}

function hasControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined && (codePoint <= 31 || codePoint === 127);
  });
}

function assertAllowedLandingUrl(value: string | null, roundId: string) {
  if (value === null) return;
  if (value.length > 2_048 || hasControlCharacter(value)) {
    throw new Error('당근 대표 링크 응답이 올바르지 않습니다.');
  }

  try {
    const url = new URL(value);
    const linkedRoundId = url.searchParams.get('round');
    if (
      url.origin !== CONSUMER_ORIGIN ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      (linkedRoundId !== null && linkedRoundId !== roundId)
    ) {
      throw new Error('허용되지 않은 당근 대표 링크입니다.');
    }
  } catch {
    throw new Error('당근 대표 링크 응답이 올바르지 않습니다.');
  }
}

function isUsableProduct(product: Product, storeId: string): boolean {
  return (
    product.storeId === storeId &&
    isSafeProductId(product.id) &&
    typeof product.name === 'string' &&
    product.name.trim().length > 0 &&
    !hasControlCharacter(product.name) &&
    Number.isSafeInteger(product.price) &&
    // 서버는 0원 상품을 받는다. 한 상품 때문에 회차 편집 전체를 막지 않는다(회차 가격은 1원 이상만 저장된다).
    product.price >= 0 &&
    typeof product.isActive === 'boolean'
  );
}

function buildConsumerUrl(pathname: string, roundId: string): string {
  const url = new URL(pathname, CONSUMER_ORIGIN);
  url.searchParams.set('round', roundId);
  url.searchParams.set('utm_source', 'carrot');
  return url.toString();
}

export function buildRoundPageData(
  round: SellerSaleRound,
  providedProducts: readonly Product[],
): RoundPageData {
  const roundId = readSafeRoundId(round.id);
  if (!roundId) throw new Error('회차 식별자 응답이 올바르지 않습니다.');
  assertAllowedLandingUrl(round.carrotLandingUrl, roundId);

  const roundProductIds = new Set<string>();
  for (const item of round.items) {
    if (!isSafeProductId(item.productId) || roundProductIds.has(item.productId)) {
      throw new Error('회차 상품 식별자 응답이 올바르지 않습니다.');
    }
    roundProductIds.add(item.productId);
  }

  const products = providedProducts.filter((product) => product.storeId === round.storeId);
  const productIds = new Set<string>();
  for (const product of products) {
    if (!isUsableProduct(product, round.storeId) || productIds.has(product.id)) {
      throw new Error('가게 상품 응답이 올바르지 않습니다.');
    }
    productIds.add(product.id);
  }

  const productLinks = products.map((product) => ({
    productId: product.id,
    url: buildConsumerUrl(`/products/${encodeURIComponent(product.id)}`, roundId),
  }));

  return {
    products,
    carrotLinks: {
      representativeUrl: buildConsumerUrl('/', roundId),
      productLinks,
    },
  };
}

/**
 * 마감한 회차 맨 아래의 작은 "회차 완료"와 그 안내. 완료할 차례(FINISHED)면 할 일 카드에 크게 나오므로 여기에는 없다.
 * 취소가 끝나지 않은 회차는 완료할 수 없어 둘 다 숨기고, 주문을 읽지 못했으면 남은 주문을 두고 말하지 않는다.
 */
export function resolveCompleteBelow(
  round: Pick<SaleRound, 'status' | 'cancellation'>,
  orders: { waiting: boolean; unknown: boolean; stage: TodayStage | null },
): { button: boolean; hint: boolean } {
  const button =
    round.status === 'CLOSED' &&
    !orders.waiting &&
    !isRoundCancelling(round) &&
    orders.stage !== 'FINISHED';
  return { button, hint: button && !orders.unknown };
}
