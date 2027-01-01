import type { Order, RedeliveryFeeActions } from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import {
  buildRedeliveryFeeRequest,
  changeFeeConfirmMessage,
  checkNewRedeliveryFee,
  FEE_AMOUNT_RANGE_HINT,
  FEE_SAME_AMOUNT_HINT,
  hasRedeliveryFeeActions,
  REDELIVERY_FEE_DONE_MESSAGE,
  redeliveryFeeLabel,
  redeliveryFeePaidLabel,
  requestsLeftMessage,
} from './redelivery-fee';

const HELD_AT = '2027-01-26T00:00:00.000Z';
const actions = (overrides: Partial<RedeliveryFeeActions> = {}): RedeliveryFeeActions => ({
  canChangeAmount: true,
  canWaive: true,
  canRequestPayment: true,
  requestsLeftToday: 3,
  ...overrides,
});
const hold = (overrides: Partial<NonNullable<Order['deliveryHold']>>) =>
  ({ heldAt: HELD_AT, customerResponsible: true, redeliveryFee: 5000, ...overrides }) as NonNullable<
    Order['deliveryHold']
  >;
const payment = (overrides: Partial<NonNullable<Order['redeliveryPayment']>>) =>
  ({
    required: true,
    paid: false,
    canPay: true,
    requiresRecovery: false,
    ...overrides,
  }) as NonNullable<Order['redeliveryPayment']>;

describe('재배송비 요청', () => {
  it('세 동작을 각각의 경로로 보내고 보던 보류를 함께 싣는다', () => {
    const base = '/stores/store-1/orders/order-1/redelivery-fee';
    const build = (command: Parameters<typeof buildRedeliveryFeeRequest>[3]) => {
      const { path, init } = buildRedeliveryFeeRequest('store-1', 'order-1', HELD_AT, command);
      return [init.method, path, JSON.parse(init.body)];
    };
    expect(build({ kind: 'change', amount: 3000 })).toEqual([
      'PATCH',
      base,
      { heldAt: HELD_AT, amount: 3000 },
    ]);
    expect(build({ kind: 'waive' })).toEqual(['POST', `${base}/waive`, { heldAt: HELD_AT }]);
    expect(build({ kind: 'request' })).toEqual(['POST', `${base}/request`, { heldAt: HELD_AT }]);
  });
});

describe('새 재배송비 입력', () => {
  it('1원부터 10,000원까지의 다른 금액만 보낸다', () => {
    expect(checkNewRedeliveryFee(3000, 5000)).toEqual({ ok: true, amount: 3000 });
    expect(checkNewRedeliveryFee('10000', 5000)).toEqual({ ok: true, amount: 10_000 });
    expect(checkNewRedeliveryFee(5000, 5000)).toEqual({ ok: false, hint: FEE_SAME_AMOUNT_HINT });
    for (const value of ['', 0, 10_001, 1500.5, 'abc']) {
      expect(checkNewRedeliveryFee(value, 5000)).toEqual({
        ok: false,
        hint: FEE_AMOUNT_RANGE_HINT,
      });
    }
    expect(FEE_AMOUNT_RANGE_HINT).toBe('1원부터 10,000원까지 정할 수 있어요.');
  });

  it('바꾸기 전에 지금 금액과 새 금액을 함께 보인다', () => {
    expect(changeFeeConfirmMessage(5000, 3000)).toContain('5,000원에서 3,000원으로');
  });
});

describe('결제 다시 요청 안내', () => {
  it('발송 결과를 모르므로 보냈다고 말하지 않고, 실패를 볼 수 있는 곳을 알린다', () => {
    expect(REDELIVERY_FEE_DONE_MESSAGE.request).toBe(
      '결제 요청을 보내고 있어요. 보내지 못하면 아래 연락·환불·분쟁 기록에 남아요.',
    );
    expect(requestsLeftMessage(0)).toBe(
      '오늘은 결제 요청을 더 보낼 수 없어요. 내일 다시 보낼 수 있어요.',
    );
  });
});

describe('재배송비 표시', () => {
  it('받지 않는 보류를 아직 정하지 않은 것처럼 보이지 않는다', () => {
    expect(redeliveryFeeLabel(hold({}))).toBe('5,000원');
    expect(redeliveryFeeLabel(hold({ customerResponsible: false, redeliveryFee: null }))).toBe(
      '받지 않음',
    );
  });

  it('결제 여부를 보인다', () => {
    expect(redeliveryFeePaidLabel(undefined)).toBeNull();
    expect(redeliveryFeePaidLabel(payment({ required: false }))).toBeNull();
    expect(redeliveryFeePaidLabel(payment({}))).toBe('아직 결제하지 않음');
    expect(redeliveryFeePaidLabel(payment({ paid: true, canPay: false }))).toBe('결제함');
    expect(redeliveryFeePaidLabel(payment({ requiresRecovery: true }))).toBe('확인 필요');
  });

  it('서버가 알려 주지 않았거나 할 수 있는 일이 없으면 버튼을 보이지 않는다', () => {
    expect(hasRedeliveryFeeActions(undefined)).toBe(false);
    expect(hasRedeliveryFeeActions(actions({ canChangeAmount: false, canWaive: false }))).toBe(
      false,
    );
    expect(hasRedeliveryFeeActions(actions({ canChangeAmount: false }))).toBe(true);
  });
});
