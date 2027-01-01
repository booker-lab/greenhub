// 되돌릴 수 없는 소비자 동작(주문 취소·배송지 삭제) 확인창에 넣을 글자를 만드는 순수 함수.
// 순서와 모양은 design-direction §5 "위험 동작 확인창"을 따른다: 제목 = 동작 + 대상 → 대상 정보(이름–값) →
// 돈의 흐름(이름–값) → 되돌릴 수 없으면 빨간 한 줄 → 확정 버튼 문구.
// 읽을 수 없는 값은 줄을 빼고, 시스템 id·null·NaN 같은 글자는 만들지 않는다.

/** 확인창 이름–값 상자의 한 줄. */
export interface ConfirmRow {
  label: string;
  value: string;
}

export interface ConfirmDialogContent {
  /** 동작 + 대상("주문 20261112-000012 취소", "배송지 집 삭제"). */
  title: string;
  /** 대상 정보. */
  facts: ConfirmRow[];
  /** 돈의 흐름. */
  flow: ConfirmRow[];
  /** 되돌릴 수 없으면 확정 버튼 위의 빨간 한 줄. */
  warning: string | null;
  confirmLabel: string;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** "대표 상품 외 n개". 이름이 없으면 null. */
export function summarizeProductNames(names: readonly unknown[]): string | null {
  const valid = names.map(clean).filter((name) => name.length > 0);
  if (valid.length === 0) return null;
  return valid.length === 1 ? valid[0] : `${valid[0]} 외 ${valid.length - 1}개`;
}

/** 취소가 이미 진행 중인 주문의 취소 버튼 이름. 확인창의 제목·확정 버튼도 같은 이름을 쓴다(2026-12-24 사용자 결정). */
export const ORDER_CANCEL_AGAIN_LABEL = '취소 다시 요청하기';

export interface OrderCancelConfirmInput {
  orderNumber: string;
  /** 회차 직배송 주문이면 true, 공동구매 참여(예전 판매)면 false. */
  isRoundOrder: boolean;
  /** 결제를 마치지 않은 주문(결제 확인 중)이면 true. 환불할 결제가 없다. */
  paymentPending: boolean;
  /** 취소가 이미 진행 중이면 true. 처음 취소하는 것처럼 묻지 않는다. */
  cancelling?: boolean;
  totalAmount: number;
  productNames: readonly unknown[];
}

export function orderCancelConfirmContent(input: OrderCancelConfirmInput): ConfirmDialogContent {
  if (!input.isRoundOrder) {
    // 공동구매 참여 취소는 같은 틀에 기존 문구를 그대로 쓴다.
    return {
      title: input.cancelling ? ORDER_CANCEL_AGAIN_LABEL : '공동구매 참여를 취소할까요?',
      facts: [],
      flow: [],
      warning: '취소하면 되돌릴 수 없어요.',
      confirmLabel: input.cancelling ? ORDER_CANCEL_AGAIN_LABEL : '참여 취소하기',
    };
  }

  const orderNumber = clean(input.orderNumber);
  const products = summarizeProductNames(input.productNames);
  const flow: ConfirmRow[] = [];
  if (input.paymentPending) {
    // 결제를 마치지 않은 주문은 환불을 약속하지 않는다.
    flow.push({ label: '결제', value: '결제 전 주문이에요' });
  } else if (Number.isSafeInteger(input.totalAmount) && input.totalAmount >= 0) {
    // 주문 상세 응답에는 결제 수단 이름이 없다. 어디로 돌아가는지만 "결제한 수단"으로 알린다.
    flow.push({
      label: '환불',
      value: `${input.totalAmount.toLocaleString('ko-KR')}원 · 결제한 수단`,
    });
  }
  const facts: ConfirmRow[] = products ? [{ label: '상품', value: products }] : [];
  if (input.cancelling && orderNumber) facts.unshift({ label: '주문번호', value: orderNumber });
  const title = orderNumber ? `주문 ${orderNumber} 취소` : '주문 취소';
  return {
    title: input.cancelling ? ORDER_CANCEL_AGAIN_LABEL : title,
    facts,
    flow,
    warning: '취소한 주문은 되살릴 수 없어요.',
    confirmLabel: input.cancelling ? ORDER_CANCEL_AGAIN_LABEL : '주문 취소하기',
  };
}

export interface AddressDeleteConfirmInput {
  label: unknown;
  address: unknown;
  addressDetail?: unknown;
}

export function addressDeleteConfirmContent(
  input: AddressDeleteConfirmInput,
): ConfirmDialogContent {
  const label = clean(input.label);
  const fullAddress = [clean(input.address), clean(input.addressDetail)]
    .filter((part) => part.length > 0)
    .join(' ');
  return {
    title: label ? `배송지 ${label} 삭제` : '배송지 삭제',
    // 주소는 줄이지 않고 전체를 넘긴다(창이 줄을 나눠 보인다).
    facts: fullAddress ? [{ label: '주소', value: fullAddress }] : [],
    flow: [],
    warning: null,
    confirmLabel: '삭제하기',
  };
}

/** 담아 둔 상품을 다른 옵션으로 다시 담을 때의 확인창. 장바구니는 같은 회차 상품을 한 가지 옵션으로만 담는다. */
export function optionReplaceConfirmContent(
  current: { optionLabel?: string; quantity: number },
  next: { optionLabel?: string; quantity: number; price: number },
): ConfirmDialogContent {
  const line = (item: { optionLabel?: string; quantity: number }) =>
    `${item.optionLabel ?? '옵션 없음'}, ${item.quantity}개`;
  const quantity = current.quantity + next.quantity;
  return {
    title: '담아 둔 옵션을 바꿀까요?',
    facts: [
      { label: '담아 둔 것', value: line(current) },
      { label: '지금 고른 것', value: line(next) },
    ],
    flow: [
      { label: '바꾼 뒤', value: line({ ...next, quantity }) },
      { label: '금액', value: `${(next.price * quantity).toLocaleString('ko-KR')}원` },
    ],
    warning: '같은 상품은 한 가지 옵션으로만 담을 수 있어요.',
    confirmLabel: '바꿔 담기',
  };
}
