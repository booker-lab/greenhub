import { getApiBaseUrl } from '@/lib/api-base-url';
import {
  isPaidOrder,
  isSameProductLine,
  type PurchaseLine,
  purchaseLinesOfOrder,
} from '@/lib/checkout-purchase';
import { isCancellingBeforeArrival } from '@/lib/order-delivery-date';

/**
 * 결제를 마치지 않아 자리를 잡아 둔 내 주문 찾기.
 *
 * 결제창을 닫아도 주문은 결제 대기로 남고 수량과 배송지 한 자리를 최대 15분 잡아 둔다. 그 자리가 마지막이면 회차나
 * 상품이 마감으로 보여, 결제할 수 있는 손님도 포기하게 된다. 이때 결제 화면과 장바구니는 마감 대신 그 주문의 주문
 * 상세로 보내 "이어서 결제하기"를 누르게 한다. 새 주문을 만들지 않고 같은 결제(paymentId = 주문 ID)를 이어 가므로 두 번
 * 결제되지 않는다. 같은 상품을 다른 주문에서 이미 결제했으면 이어서 결제를 권하지 않는다.
 */

export const PENDING_ROUND_ORDER_TITLE = '결제를 마치지 않은 주문이 있어요.';
export const PENDING_ROUND_ORDER_DETAIL = '상품을 잠시 맡아 뒀어요. 이어서 결제해 주세요.';
// 결제 화면에서 여기까지 온 손님은 배송지·수량·요청사항을 고친 것이다. 앞 주문은 고치기 전 내용이라 함께 알린다.
export const PENDING_ROUND_ORDER_KEPT_NOTICE = '앞 주문은 처음 적은 내용 그대로예요.';
export const PENDING_ROUND_ORDER_REORDER_NOTICE =
  '바꾸려면 주문 상세에서 그 주문을 취소하고 다시 주문해 주세요.';
export const PENDING_ROUND_ORDER_ITEM_LABEL = '결제를 기다리고 있어요';

// 한 손님이 같은 회차에 잡아 둘 수 있는 결제 대기 주문은 3건이다(lib/checkout-hold-limit). 예약이 끝났지만 아직 정리되지
// 않은 주문이 섞일 수 있어 조금 더 본다.
const MAX_CANDIDATES = 5;

type ProductLine = Pick<PurchaseLine, 'roundItemId' | 'optionChoiceIds'>;

export interface PendingRoundOrder {
  orderId: string;
  /** 이 주문의 결제 금액(서버 값). */
  amount: number;
  lines: PurchaseLine[];
}

interface CandidateOrder {
  id: string;
  storeId: string;
  lines: PurchaseLine[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function overlaps(left: readonly ProductLine[], right: readonly ProductLine[]): boolean {
  return left.some((line) => right.some((other) => isSameProductLine(line, other)));
}

/** 같은 회차의 결제 대기 주문 가운데 이번 상품과 겹치는 것. 이미 결제한 주문과 상품이 겹치면 뺀다. */
export function pendingRoundOrderCandidates(
  orders: unknown,
  target: { roundId: string; lines: readonly ProductLine[] },
): CandidateOrder[] {
  const inRound = (Array.isArray(orders) ? orders : []).filter(
    (order): order is Record<string, unknown> => isRecord(order) && order.roundId === target.roundId,
  );
  const paidLines = inRound.filter(isPaidOrder).flatMap(purchaseLinesOfOrder);
  return inRound
    .flatMap((order) => {
      const { id, storeId, status, cancellation, paymentOnHold } = order;
      if (
        typeof id !== 'string' ||
        typeof storeId !== 'string' ||
        status !== 'PENDING' ||
        paymentOnHold === true ||
        isCancellingBeforeArrival({ status, cancellation })
      ) {
        return [];
      }
      const lines = purchaseLinesOfOrder(order);
      return overlaps(lines, target.lines) && !overlaps(lines, paidLines)
        ? [{ id, storeId, lines }]
        : [];
    })
    .slice(0, MAX_CANDIDATES);
}

/**
 * 지금 이어서 결제할 수 있는 내 주문. 예약이 살아 있는지는 서버(`payment-resume`, 읽기만 한다)가 정한다.
 * 없거나 확인하지 못하면 null이고, 화면은 마감 안내를 그대로 보인다.
 */
export async function findPendingRoundOrder(target: {
  userId: string;
  accessToken: string;
  roundId: string;
  lines: readonly ProductLine[];
}): Promise<PendingRoundOrder | null> {
  const headers = { Authorization: `Bearer ${target.accessToken}` };
  try {
    const response = await fetch(
      `${getApiBaseUrl()}/orders?userId=${encodeURIComponent(target.userId)}`,
      { headers },
    );
    if (!response.ok) return null;
    for (const order of pendingRoundOrderCandidates(await response.json(), target)) {
      const resume = await fetch(
        `${getApiBaseUrl()}/stores/${encodeURIComponent(order.storeId)}/orders/${encodeURIComponent(order.id)}/payment-resume`,
        { method: 'POST', headers },
      );
      if (!resume.ok) continue;
      const body: unknown = await resume.json();
      const payment = isRecord(body) && body.orderId === order.id ? body.portonePaymentParams : null;
      if (isRecord(payment) && Number.isSafeInteger(payment.amount)) {
        return { orderId: order.id, amount: payment.amount as number, lines: order.lines };
      }
    }
  } catch {
    // 확인하지 못하면 마감 안내를 그대로 둔다.
  }
  return null;
}

export function pendingRoundOrderPath(order: PendingRoundOrder): string {
  return `/mypage/orders/${encodeURIComponent(order.orderId)}`;
}
