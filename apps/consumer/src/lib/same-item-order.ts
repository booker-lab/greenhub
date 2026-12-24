import { getApiBaseUrl } from '@/lib/api-base-url';
import { isClosedOrder, isPaidOrder } from '@/lib/checkout-purchase';
import { isPaymentOnHold } from '@/lib/order-pending-payment';

/**
 * 같은 회차 상품·같은 옵션의 다른 주문이 이미 있다는 주문 생성 거절(2026-12-24).
 *
 * 이미 결제한 줄 모르고 다시 누른 것인지는 서버가 주문을 만들기 직전에 고객의 주문을 직접 보고 알려 준다. 앱은 이
 * 브라우저의 기록으로 추측하지 않고 이 답대로만 움직인다(다른 탭·다른 기기·저장 실패에서도 같다). 손님이 이미 아는
 * 주문과 그때의 결제 상태는 `acknowledgedOrders`로 늘 보내고, 그 목록은 이 결제의 시작 기록에 둔다(lib/checkout-start).
 * 결제 대기로 확인한 주문이 다시 보내기 직전에 결제돼도, 예전 결제 시도를 이어 써도 서버가 다시 알려 준다.
 *
 * 남는 틈: 결제창 두 개를 동시에 열어 둘 다 결제하는 경우와, 주문 상세에서 예전 결제 대기 주문을 이어서 결제하는
 * 경우는 막지 않는다. 주문을 만드는 요청이 없거나 이미 끝난 뒤라 서버가 알려 줄 자리가 없다.
 */

// API `SAME_ITEM_ORDER_EXISTS_CODE`와 같은 문자열이다.
export const SAME_ITEM_ORDER_EXISTS_CODE = 'SAME_ITEM_ORDER_EXISTS';
export const ALREADY_PAID_ITEM_TITLE = '이미 결제한 상품이에요.';
export const ALREADY_PAID_ITEM_DETAIL =
  '주문 내역에서 확인할 수 있어요. 하나 더 사려면 ‘하나 더 결제하기’를 눌러 주세요.';
export const CHECKOUT_BUY_AGAIN_LABEL = '하나 더 결제하기';
export const PREVIOUS_PAYMENT_UNCHECKED_MESSAGE =
  '앞에 누른 결제를 확인하지 못했어요. 잠시 뒤 다시 눌러 주세요.';

type PreviousPayment = 'paid' | 'unpaid' | 'held' | 'unknown';

export interface SameItemOrder {
  orderId: string;
  /** 결제한 주문이면 true, 결제 대기(또는 모르는 값)면 false. */
  paid: boolean;
  /** 이번 상품과 겹친 회차 상품. */
  roundItemIds: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 이 거절이면 겹치는 주문, 다른 응답이면 null. 목록을 읽을 수 없으면 빈 배열이고, 부르는 쪽은 확인하지 못한 것으로 본다. */
export function readSameItemOrders(status: number, body: unknown): SameItemOrder[] | null {
  if (status !== 409 || !isRecord(body) || body.code !== SAME_ITEM_ORDER_EXISTS_CODE) return null;
  const orders = Array.isArray(body.orders) ? body.orders : [];
  const read = orders.flatMap((order) =>
    isRecord(order) &&
    typeof order.orderId === 'string' &&
    order.orderId.length > 0 &&
    Array.isArray(order.roundItemIds) &&
    order.roundItemIds.every((id): id is string => typeof id === 'string')
      ? [
          {
            orderId: order.orderId,
            paid: order.paymentState === 'paid',
            roundItemIds: order.roundItemIds,
          },
        ]
      : [],
  );
  return read.length === orders.length ? read : [];
}

/** 서버의 주문을 읽는다. 읽지 못하면 null. */
export async function readServerOrder(orderId: string, accessToken: string): Promise<unknown> {
  try {
    const response = await fetch(`${getApiBaseUrl()}/orders/${encodeURIComponent(orderId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

/**
 * 결제 대기인 앞 주문이 정말 결제되지 않았는지 서버에 묻는다. 서버가 결제사에 직접 확인한다.
 * 확실히 결제되지 않았거나 취소·종결된 주문만 unpaid다. held는 손님이 결제했지만 확정이 멈춘 주문이다.
 * 확인하지 못하면 unknown이다. held·unknown이면 새 주문을 만들면 안 된다.
 * 확인하면서 주문을 읽었으면 함께 돌려줘, 부르는 쪽이 다시 읽지 않고 그 주문으로 정리하게 한다.
 */
export async function checkPreviousPayment(
  orderId: string,
  accessToken: string,
): Promise<{ payment: PreviousPayment; order?: unknown }> {
  let result: unknown;
  try {
    const response = await fetch(
      `${getApiBaseUrl()}/payments/orders/${encodeURIComponent(orderId)}/check`,
      { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` } },
    );
    const body: unknown = response.ok ? await response.json() : null;
    result = isRecord(body) ? body.result : null;
  } catch {
    return { payment: 'unknown' };
  }
  if (result === 'not_paid') return { payment: 'unpaid' };
  if (result !== 'finalized' && result !== 'not_pending') return { payment: 'unknown' };
  const order = await readServerOrder(orderId, accessToken);
  if (isPaymentOnHold(order)) return { payment: 'held', order };
  if (isPaidOrder(order)) return { payment: 'paid', order };
  return { payment: isClosedOrder(order) ? 'unpaid' : 'unknown', order };
}
