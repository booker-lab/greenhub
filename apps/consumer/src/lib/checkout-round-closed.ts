import type { SaleRound } from '@greenhub/shared';
import { isRoundFull, isRoundOrderClosed, ROUND_FULL_TITLE } from '@/lib/round-schedule-label';

// 체크아웃에 머무는 동안 회차 주문이 마감됐는지 판정한다(UX 감사 C-13).
// 근거는 두 가지다: 결제를 누를 때 받은 주문 생성 거절 응답, 이미 가진 회차 일정·상태.

/** 회차 주문이 마감됐을 때 결제 버튼 위에 보이는 안내. */
export const ROUND_ORDER_CLOSED_MESSAGE = '이번 회차 주문이 마감됐어요.';

/**
 * 주문 생성 API가 회차 주문 창이 닫혀 거절할 때 쓰는 문구
 * (apps/api/src/sale-rounds/sale-round-state.contract.ts의 assertOrderWindowOpen).
 * API는 이 거절을 409 Conflict와 문구로만 구분한다(별도 코드값이 없다). 그래서 문구 비교는 여기 한 곳에만 둔다.
 * - '현재 주문 가능한 회차가 아닙니다.': 자동 상태 계산 뒤 OPEN이 아니다(마감 시각 지남·수량 마감·종료·취소).
 * - '주문 마감된 회차입니다.': OPEN인데 주문 마감 시각이 지났다.
 */
const ROUND_ORDER_WINDOW_CLOSED_MESSAGES: ReadonlySet<string> = new Set([
  '현재 주문 가능한 회차가 아닙니다.',
  '주문 마감된 회차입니다.',
]);

/**
 * 남은 자리가 없어 주문이 거절됐을 때 API가 주는 문구(apps/api/src/orders/order-capacity.service.ts).
 * API는 이 거절도 409와 문구로만 구분한다. 회차는 열려 있지만 이번 상품·배송지의 자리가 없다. 값은 손님에게 보일 글이다.
 */
const ROUND_CAPACITY_MESSAGES: ReadonlyMap<string, string> = new Map([
  [
    '회차 상품 수량이 마감되었습니다.',
    '남은 수량이 모자라 주문할 수 없어요. 수량을 줄이거나 다른 상품을 골라 주세요.',
  ],
  [
    '이번 회차 상품 수량 한도가 마감되었습니다.',
    '이번 회차에 남은 수량이 모자라 주문할 수 없어요. 수량을 줄여 다시 시도해 주세요.',
  ],
  [
    '이번 회차 배송지 한도가 마감되었습니다.',
    `${ROUND_FULL_TITLE}. 자리가 나면 다시 주문할 수 있어요.`,
  ],
]);

/**
 * 결제 버튼 위에 보일 글. 자리·수량이 모자란 회차는 아직 마감이 아니므로 서버의 "마감" 문구 대신 할 일을 알린다.
 * 판정은 서버 문구로 하므로 상태에는 원문을 두고, 그릴 때만 바꾼다. 다른 문구는 그대로다.
 */
export function checkoutErrorText(message: string): string {
  return ROUND_CAPACITY_MESSAGES.get(message.trim()) ?? message;
}

/** 결제 화면에 보인 주문 거절 문구가 자리가 없다는 것인지. */
export function isRoundCapacityMessage(message: string | undefined): boolean {
  return message !== undefined && ROUND_CAPACITY_MESSAGES.has(message.trim());
}

/**
 * 1인 상한(한 분당 n개) 거절 문장의 끝에, 결제 대기 수량이 섞였을 때만 API가 붙이는 문장
 * (order-capacity.service.ts perCustomerItemLimitMessage). 앞부분은 상품 이름과 개수에 따라 바뀌므로 이 끝만 본다.
 */
const PENDING_ITEM_LIMIT_HINT = '결제를 마치지 않은 이전 결제 시도는 15분 안에 자동으로 풀려요.';

/** 결제 화면에 보인 주문 거절 문구가, 내 결제 대기 주문의 수량까지 합쳐 1인 상한을 넘었다는 것인지. */
export function isPendingItemLimitMessage(message: string | undefined): boolean {
  return message !== undefined && message.trim().endsWith(PENDING_ITEM_LIMIT_HINT);
}

/** 1인 상한을 넘었다는 거절 문장에 늘 들어가는 말(order-capacity.service.ts perCustomerItemLimitMessage). */
const ITEM_LIMIT_PATTERN = /한 분당 \d+개까지 주문할 수 있어요/;

/** 결제 화면에 보인 주문 거절이, 상품이나 수량을 바꿔야 풀리는 것(자리·수량 부족, 1인 상한)인지. */
export function needsItemChange(message: string | undefined): boolean {
  return (
    message !== undefined && (isRoundCapacityMessage(message) || ITEM_LIMIT_PATTERN.test(message))
  );
}

/** setTimeout이 받을 수 있는 가장 긴 지연(약 24.8일). 이보다 먼 마감은 타이머를 걸지 않는다. */
const MAX_TIMER_DELAY_MS = 2_147_483_647;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 주문 생성 응답(상태 코드·본문)이 회차 주문 마감 거절인지. */
export function isRoundOrderClosedRejection(status: number, body: unknown): boolean {
  if (status !== 409 || !isRecord(body) || typeof body.message !== 'string') return false;
  return ROUND_ORDER_WINDOW_CLOSED_MESSAGES.has(body.message.trim());
}

/**
 * 주문 마감 시각까지 남은 시간(ms). 화면을 그 시각에 다시 그려 지나간 마감을 알아보는 데 쓴다.
 * 시각이 잘못됐거나 이미 지났거나 타이머로 걸 수 없을 만큼 멀면 null.
 */
export function msUntilRoundOrderClose(orderCloseAt: string, nowMillis: number): number | null {
  const closeAt = Date.parse(orderCloseAt);
  if (!Number.isFinite(closeAt) || !Number.isFinite(nowMillis)) return null;
  const delay = closeAt - nowMillis;
  if (delay <= 0 || delay > MAX_TIMER_DELAY_MS) return null;
  return delay;
}

export interface CheckoutRoundClosedInput {
  /** 장바구니와 맞춰 본 회차. 아직 모르면 null. */
  round: Pick<SaleRound, 'status' | 'schedule' | 'closeReason'> | null;
  nowMillis: number;
  /** 결제를 누를 때 주문 생성 API가 회차 마감으로 거절했는지. */
  closedByOrderResponse: boolean;
  /** 그 거절 뒤에 회차를 다시 읽었는지. 읽었으면 거절이 아니라 새로 읽은 회차로 판정한다. */
  rereadAfterResponse?: boolean;
  /** 주문 생성·결제창 진행 중이면 결과를 기다린다(이미 만든 주문의 결제가 끝날 수 있다). */
  paymentInFlight: boolean;
}

/** 내 결제 대기 주문을 취소하면 같은 회차에 다시 주문할 수 있는지. 자리가 차서 닫힌 회차는 자리가 풀리면 다시 열린다. */
export function canReorderAfterCancel(
  round: Pick<SaleRound, 'status' | 'closeReason' | 'schedule'> | null,
  nowMillis: number,
): boolean {
  if (!round || !(Date.parse(round.schedule.orderCloseAt) > nowMillis)) return false;
  return round.status === 'OPEN' || isRoundFull(round, nowMillis);
}

export type CheckoutRoundBlock = 'closed' | 'full' | null;

/**
 * 체크아웃에서 결제 버튼을 끄고 보일 회차 안내. closed: 주문 마감, full: 자리가 모두 참(자리가 나면 다시 열린다),
 * null: 막지 않는다.
 */
export function checkoutRoundBlock(input: CheckoutRoundClosedInput): CheckoutRoundBlock {
  if (input.paymentInFlight) return null;
  if (input.round !== null && isRoundFull(input.round, input.nowMillis)) return 'full';
  if (input.round !== null && isRoundOrderClosed(input.round, input.nowMillis)) return 'closed';
  // API의 거절 문구는 마감과 자리 참을 나누지 않는다. 회차를 다시 읽기 전까지만 마감으로 본다.
  return input.closedByOrderResponse && !(input.round !== null && input.rereadAfterResponse)
    ? 'closed'
    : null;
}
