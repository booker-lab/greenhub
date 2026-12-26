// 결제 전 재배송비를 판매자가 고치거나, 받지 않거나, 다시 요청한다. 결제·취소·환불은 실제 서비스를 쓰고
// Firestore(OCC fake)와 PortOne·알림만 가짜다.
import { Logger } from '@nestjs/common';
import {
  createRoundPaymentWorld,
  customerFaultHold,
  HELD_AT,
  REDELIVERY_FEE,
  type RoundPaymentWorld,
} from '../../test/helpers/round-payment-world';
import { AuditService } from '../common/audit/audit.service';
import { projectConsumerOrder } from './consumer-order-read-model';
import {
  FEE_ALREADY_PAID_MESSAGE,
  FEE_NOT_ADJUSTABLE_MESSAGE,
  FEE_ORDER_CANCELLING_MESSAGE,
  FEE_ORDER_CHANGED_MESSAGE,
  FEE_PAYMENT_IN_PROGRESS_MESSAGE,
  FEE_REQUEST_LIMIT_MESSAGE,
  REDELIVERY_FEE_ALREADY_PAID,
  RedeliveryFeeAdjustmentService,
} from './redelivery-fee-adjustment.service';
import { CLOSURE_CHARGE_CHECK_FAILED_MESSAGE } from './customer-fault-closure.service';
import { projectSellerOrder } from './seller-order-read-model';

type Data = Record<string, any>;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe('결제 전 재배송비를 판매자가 바꿀 때', () => {
  let world: RoundPaymentWorld;
  let fees: RedeliveryFeeAdjustmentService;
  let nowMs: number;

  beforeEach(() => {
    nowMs = Date.parse('2027-01-26T01:00:00.000Z'); // 서울 10:00
    jest.spyOn(Date, 'now').mockImplementation(() => nowMs);
    for (const method of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, method).mockImplementation(() => undefined);
    }
    world = createRoundPaymentWorld();
    fees = new RedeliveryFeeAdjustmentService(
      world.firestore,
      world.chargePayments,
      world.capacity,
      new AuditService(world.firestore, { get: () => 'secret' } as never),
      world.notifications as never,
      { dispatch: (_id: string, _label: string, task: () => Promise<void>) => task() } as never,
    );
  });

  afterEach(() => jest.restoreAllMocks());

  const command = (orderId: string, heldAt = HELD_AT) => ({
    storeId: 's',
    orderId,
    actorId: 'seller',
    heldAt,
  });
  const change = (orderId: string, amount: number) =>
    fees.changeAmount({ ...command(orderId), amount });
  const waive = (orderId: string) => fees.waive(command(orderId));
  const request = (orderId: string) => fees.requestPayment(command(orderId));
  const heldCount = () =>
    (world.occ.getData('saleRounds/r') as Data)['counters']['heldOrderCount'] as number;
  const chargeOf = (created: Data) => world.occ.getData(`orderCharges/${created['id']}`) as Data;
  const audits = () => world.occ.listData('adminAuditLogs/') as Data[];
  const transition = (orderId: string, from: string, to: string) =>
    world.lifecycle.updateStatus({
      storeId: 's',
      orderId,
      expectedStatus: from as never,
      dto: { status: to } as never,
      requesterId: 'seller',
      requesterRole: 'admin',
    });
  const cancelOrder = (orderId: string) =>
    world.lifecycle.cancelForRound({
      storeId: 's',
      orderId,
      expectedStatus: 'DELIVERY_HELD',
      reason: '판매자 취소',
    });
  const sellerView = (orderId: string) =>
    projectSellerOrder(
      { ...world.order(orderId), id: orderId, redeliveryPayment: world.redeliveryPayment(orderId) },
      'detail',
      nowMs,
    );
  const snapshot = (orderId: string) => JSON.stringify([world.order(orderId), audits(), heldCount()]);

  /** 손님이 결제창을 열어 청구가 생긴 주문. */
  async function withOpenedCharge(provider: string | null = 'READY') {
    const orderId = await world.placeHeldOrder();
    const charge = await world.requestRedeliveryFee(orderId);
    const paymentId = charge['portonePaymentId'] as string;
    if (provider) world.provider.set(paymentId, provider);
    return { orderId, charge, paymentId };
  }

  describe('금액 고치기', () => {
    it('손님이 결제창을 연 적이 없으면 결제사에 묻지 않고 금액만 바꾸고 기록을 남긴다', async () => {
      const orderId = await world.placeHeldOrder();
      world.portone.getPayment.mockClear();

      await expect(change(orderId, 3000)).resolves.toEqual({ orderId, redeliveryFee: 3000 });

      expect(world.portone.getPayment).not.toHaveBeenCalled();
      expect(world.order(orderId)['deliveryHold']).toEqual(
        customerFaultHold(HELD_AT, { redeliveryFee: 3000 }),
      );
      expect(world.redeliveryPayment(orderId)).toMatchObject({ status: 'MISSING', canPay: true });
      expect(audits()).toEqual([
        expect.objectContaining({
          action: 'store.redelivery_fee.changed',
          actorId: 'seller',
          targetType: 'order',
          targetId: orderId,
          before: { redeliveryFee: REDELIVERY_FEE, heldAt: HELD_AT },
          after: { redeliveryFee: 3000, heldAt: HELD_AT },
          createdAt: expect.anything(),
        }),
      ]);
      expect(heldCount()).toBe(1);
    });

    it('새 금액은 새 결제 ID로 결제하고, 손님 앱이 같은 멱등 키를 보내도 옛 청구를 주지 않는다', async () => {
      const { orderId, charge } = await withOpenedCharge();
      await change(orderId, 3000);

      const next = await world.requestRedeliveryFee(orderId);
      expect(next['portonePaymentId']).not.toBe(charge['portonePaymentId']);
      expect(next).toMatchObject({ amount: 3000, portonePaymentParams: { amount: 3000 } });
      // 손님 앱은 결제 ID가 청구 ID로 만들어졌는지 확인한다.
      expect(next['portonePaymentId']).toBe(`order-charge-${next['id']}`);

      world.provider.set(next['portonePaymentId'], 'PAID');
      world.amounts.set(next['portonePaymentId'], 3000);
      await world.webhook('Transaction.Paid', next['portonePaymentId']);
      expect(world.redeliveryPayment(orderId)).toMatchObject({ status: 'PAID', paid: true });
      await transition(orderId, 'DELIVERY_HELD', 'DELIVERING');
      expect(heldCount()).toBe(0);
    });

    it('손님이 열어 둔 옛 결제창에서 옛 금액을 내면 새 청구로 확정하지 않고 환불한다', async () => {
      const { orderId, charge, paymentId } = await withOpenedCharge();
      await change(orderId, 3000);

      world.provider.set(paymentId, 'PAID');
      await world.webhook('Transaction.Paid', paymentId);

      expect(chargeOf(charge)).toMatchObject({ status: 'REFUNDED', amount: REDELIVERY_FEE });
      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      expect(world.portone.refund.mock.calls[0].slice(0, 2)).toEqual([paymentId, REDELIVERY_FEE]);
      expect(world.redeliveryPayment(orderId)).toMatchObject({ canPay: true, paid: false });
      await expect(transition(orderId, 'DELIVERY_HELD', 'DELIVERING')).rejects.toThrow();
    });

    it('웹훅이 빠져도 매분 작업이 옛 결제를 찾아 환불한다', async () => {
      const paid = await withOpenedCharge();
      await change(paid.orderId, 3000);
      world.provider.set(paid.paymentId, 'PAID');
      nowMs += HOUR;
      await world.chargePayments.reconcilePendingCharges();
      expect(chargeOf(paid.charge)).toMatchObject({ status: 'REFUNDED' });
    });

    it('금액을 원래대로 되돌려도 물러난 청구를 되살리지 않고 24시간 뒤 닫는다', async () => {
      const { orderId, charge } = await withOpenedCharge();
      await change(orderId, 3000);
      await change(orderId, REDELIVERY_FEE);

      const next = await world.requestRedeliveryFee(orderId);
      expect(next['id']).not.toBe(charge['id']);
      nowMs += 25 * HOUR;
      await world.chargePayments.reconcilePendingCharges();
      expect(chargeOf(charge)).toMatchObject({ status: 'FAILED' });
      expect(chargeOf(next)).toMatchObject({ status: 'PENDING' });
      expect(audits()).toHaveLength(2);
    });

    it('같은 금액이면 손님의 결제창을 헛되게 하지 않고 기록도 남기지 않는다', async () => {
      const { orderId, charge } = await withOpenedCharge();
      await change(orderId, REDELIVERY_FEE);
      expect(world.order(orderId)['redeliveryChargeId']).toBe(charge['id']);
      expect(audits()).toHaveLength(0);
    });

    it('상한을 내리기 전에 저장된 큰 금액도 낮출 수 있다', async () => {
      const orderId = await world.placeHeldOrder();
      world.patchOrder(orderId, {
        deliveryHold: customerFaultHold(HELD_AT, { redeliveryFee: 30_000 }),
      });
      await change(orderId, 10_000);
      expect(world.order(orderId)['deliveryHold']).toMatchObject({ redeliveryFee: 10_000 });
    });
  });

  describe('받지 않기', () => {
    it('보류 중이면 고객 책임이 아닌 보류와 같아져 결제 없이 재배송한다', async () => {
      const { orderId } = await withOpenedCharge();

      await waive(orderId);

      expect(world.order(orderId)['deliveryHold']).toEqual(
        customerFaultHold(HELD_AT, { customerResponsible: false, redeliveryFee: null }),
      );
      expect(heldCount()).toBe(1);
      expect(world.redeliveryPayment(orderId)).toEqual({
        required: false,
        holdAt: null,
        chargeId: null,
        status: 'NOT_REQUIRED',
        canPay: false,
        paid: false,
        requiresRecovery: false,
      });
      expect(audits()).toEqual([
        expect.objectContaining({
          action: 'store.redelivery_fee.waived',
          before: { redeliveryFee: REDELIVERY_FEE, heldAt: HELD_AT },
          after: { redeliveryFee: 0, heldAt: HELD_AT },
        }),
      ]);
      await transition(orderId, 'DELIVERY_HELD', 'DELIVERING');
      expect(heldCount()).toBe(0);
      expect(world.order(orderId)['deliveryHold']['resolvedAt']).not.toBeNull();
    });

    it('결제를 기다리며 준비 중으로 돌아온 주문은 보류를 풀고 보류 수를 한 번만 줄인다', async () => {
      const orderId = await world.placeHeldOrder();
      await transition(orderId, 'DELIVERY_HELD', 'PREPARING');
      expect(heldCount()).toBe(1);

      await waive(orderId);

      expect(heldCount()).toBe(0);
      expect(world.order(orderId)).toMatchObject({
        status: 'PREPARING',
        deliveryHold: { customerResponsible: false, resolvedAt: expect.any(String) },
      });
      await expect(waive(orderId)).rejects.toThrow(FEE_ORDER_CHANGED_MESSAGE);
      await transition(orderId, 'PREPARING', 'DELIVERING');
      expect(heldCount()).toBe(0);
    });

    it('준비 중에서 받지 않기로 한 뒤 취소해도 보류 수가 다시 줄지 않고 본 결제만 환불한다', async () => {
      const orderId = await world.placeHeldOrder();
      await transition(orderId, 'DELIVERY_HELD', 'PREPARING');
      await waive(orderId);
      await world.lifecycle.cancelForRound({
        storeId: 's',
        orderId,
        expectedStatus: 'PREPARING',
        reason: '판매자 취소',
      });
      expect(heldCount()).toBe(0);
      expect(world.portone.refund.mock.calls.map((call) => call[0])).toEqual([orderId]);
    });

    it('늦게 결제하면 환불하고, 그 뒤 주문을 취소해도 재배송비를 두 번 환불하지 않는다', async () => {
      const { orderId, charge, paymentId } = await withOpenedCharge();
      await waive(orderId);
      world.provider.set(paymentId, 'PAID');
      await world.webhook('Transaction.Paid', paymentId);
      expect(chargeOf(charge)).toMatchObject({ status: 'REFUNDED' });

      await cancelOrder(orderId);

      expect(world.order(orderId)).toMatchObject({ status: 'CANCELLED' });
      expect(world.portone.refund.mock.calls.map((call) => call[0])).toEqual([paymentId, orderId]);
      expect(heldCount()).toBe(0);
    });

    it('나중에 다시 고객 책임으로 보류되면 손님이 새 재배송비를 결제할 수 있다', async () => {
      const { orderId, charge } = await withOpenedCharge();
      await waive(orderId);
      const laterHeldAt = '2027-01-27T00:00:00.000Z';
      world.patchOrder(orderId, {
        status: 'DELIVERY_HELD',
        deliveryHold: customerFaultHold(laterHeldAt),
      });
      expect(world.redeliveryPayment(orderId)).toMatchObject({ canPay: true });
      const next = await world.requestRedeliveryFee(orderId);
      expect(next).toMatchObject({ status: 'PENDING' });
      expect(chargeOf(next)).toMatchObject({ holdAt: laterHeldAt });
      expect(next['id']).not.toBe(charge['id']);
    });

    it('재배송비를 낸 재배송이 다시 보류되면 받지 않기만 할 수 있고, 낸 재배송비는 건드리지 않는다', async () => {
      const { orderId, charge, paymentId } = await withOpenedCharge();
      world.provider.set(paymentId, 'PAID');
      await world.webhook('Transaction.Paid', paymentId);
      const secondHeldAt = '2027-01-27T00:00:00.000Z';
      world.patchOrder(orderId, { deliveryHold: customerFaultHold(secondHeldAt) });
      const second = command(orderId, secondHeldAt);
      expect(sellerView(orderId)['redeliveryFeeActions']).toMatchObject({
        canChangeAmount: false,
        canWaive: true,
        canRequestPayment: false,
      });

      await expect(fees.changeAmount({ ...second, amount: 3000 })).rejects.toThrow(
        FEE_NOT_ADJUSTABLE_MESSAGE,
      );
      await expect(fees.requestPayment(second)).rejects.toThrow(FEE_NOT_ADJUSTABLE_MESSAGE);
      await fees.waive(second);

      expect(chargeOf(charge)).toMatchObject({ status: 'PAID' });
      expect(chargeOf(charge)).not.toHaveProperty('supersededAt');
      expect(world.order(orderId)['redeliveryChargeId']).toBe(charge['id']);
      await transition(orderId, 'DELIVERY_HELD', 'DELIVERING');
      expect(world.portone.refund).not.toHaveBeenCalled();
    });
  });

  describe.each([
    ['금액 고치기', (orderId: string) => change(orderId, 3000)],
    ['받지 않기', (orderId: string) => waive(orderId)],
    ['다시 요청', (orderId: string) => request(orderId)],
  ])('%s를 막는 때', (_label, act) => {
    it('결제사에서 이미 결제됐으면 확정한 뒤 거절한다', async () => {
      const { orderId, charge } = await withOpenedCharge('PAID');

      await expect(act(orderId)).rejects.toMatchObject({
        status: 409,
        response: { code: REDELIVERY_FEE_ALREADY_PAID, message: FEE_ALREADY_PAID_MESSAGE },
      });

      expect(chargeOf(charge)).toMatchObject({ status: 'PAID' });
      expect(world.redeliveryPayment(orderId)).toMatchObject({ paid: true });
      expect(world.order(orderId)['deliveryHold']).toEqual(customerFaultHold(HELD_AT));
      expect(audits()).toHaveLength(0);
      expect(world.notifications.sendToUser).not.toHaveBeenCalled();
      expect(world.portone.refund).not.toHaveBeenCalled();
      // 확정된 뒤에는 결제사에 묻지 않고 같은 이유로 거절한다.
      await expect(act(orderId)).rejects.toThrow(FEE_ALREADY_PAID_MESSAGE);
    });

    it.each([
      ['PAY_PENDING', FEE_PAYMENT_IN_PROGRESS_MESSAGE],
      ['VIRTUAL_ACCOUNT_ISSUED', FEE_PAYMENT_IN_PROGRESS_MESSAGE],
      ['PARTIAL_CANCELLED', CLOSURE_CHARGE_CHECK_FAILED_MESSAGE],
    ])('결제사 상태가 %s면 바꾸지 않는다', async (status, message) => {
      const { orderId } = await withOpenedCharge(status);
      const before = snapshot(orderId);
      await expect(act(orderId)).rejects.toThrow(message);
      expect(snapshot(orderId)).toBe(before);
    });

    it('결제사를 읽지 못하면 바꾸지 않는다', async () => {
      const { orderId } = await withOpenedCharge();
      world.portone.getPayment.mockRejectedValueOnce(new Error('timeout'));
      const before = snapshot(orderId);
      await expect(act(orderId)).rejects.toThrow(CLOSURE_CHARGE_CHECK_FAILED_MESSAGE);
      expect(snapshot(orderId)).toBe(before);
    });

    it.each([null, 'FAILED'])('결제가 끝나지 않았으면(%p) 할 수 있다', async (status) => {
      const { orderId } = await withOpenedCharge(status);
      await expect(act(orderId)).resolves.toMatchObject({ orderId });
    });

    it('결제사를 확인한 직후 웹훅이 결제를 확정하면 거절한다', async () => {
      const { orderId, charge, paymentId } = await withOpenedCharge();
      let paid = false;
      world.occ.setBeforeCommit(async ({ writes }) => {
        const mine = writes.some((write) => write.path === `orders/${orderId}`);
        if (paid || !mine) return;
        paid = true;
        world.provider.set(paymentId, 'PAID');
        await world.webhook('Transaction.Paid', paymentId);
      });

      await expect(act(orderId)).rejects.toThrow(FEE_ALREADY_PAID_MESSAGE);

      world.occ.clearHooks();
      expect(paid).toBe(true);
      expect(chargeOf(charge)).toMatchObject({ status: 'PAID' });
      expect(world.order(orderId)['deliveryHold']).toEqual(customerFaultHold(HELD_AT));
      expect(audits()).toHaveLength(0);
      expect(heldCount()).toBe(1);
    });

    it('확인하는 사이 손님이 결제를 시작해 청구가 새로 생기면 거절한다', async () => {
      const orderId = await world.placeHeldOrder();
      let created = false;
      world.occ.setBeforeCommit(async ({ writes }) => {
        const mine = writes.some((write) => write.path === `orders/${orderId}`);
        if (created || !mine) return;
        created = true;
        await world.requestRedeliveryFee(orderId);
      });
      await expect(act(orderId)).rejects.toThrow(FEE_ORDER_CHANGED_MESSAGE);
      world.occ.clearHooks();
      expect(world.redeliveryPayment(orderId)).toMatchObject({ status: 'PENDING', canPay: true });
      expect(audits()).toHaveLength(0);
    });

    it('재배송이 이미 시작된 주문은 바꾸지 않는다', async () => {
      const { orderId, paymentId } = await withOpenedCharge('PAID');
      await world.webhook('Transaction.Paid', paymentId);
      await transition(orderId, 'DELIVERY_HELD', 'DELIVERING');
      const before = snapshot(orderId);
      await expect(act(orderId)).rejects.toThrow(FEE_ORDER_CHANGED_MESSAGE);
      expect(snapshot(orderId)).toBe(before);
    });

    it.each(['REFUNDING', 'REFUND_FAILED', 'LOCAL_PENDING', 'LOCAL_FAILED'])(
      '취소가 진행 중(%s)이면 바꾸지 않는다',
      async (status) => {
        const { orderId } = await withOpenedCharge();
        world.patchOrder(orderId, { cancellation: { status } });
        const before = snapshot(orderId);
        await expect(act(orderId)).rejects.toThrow(FEE_ORDER_CANCELLING_MESSAGE);
        expect(snapshot(orderId)).toBe(before);
      },
    );

    it('다른 가게 주문은 없는 주문으로 답하고, 보던 보류가 바뀌었으면 거절한다', async () => {
      const orderId = await world.placeHeldOrder();
      world.patchOrder(orderId, { storeId: 'other' });
      await expect(act(orderId)).rejects.toMatchObject({ status: 404 });
      world.patchOrder(orderId, {
        storeId: 's',
        deliveryHold: customerFaultHold('2027-01-28T00:00:00.000Z'),
      });
      await expect(act(orderId)).rejects.toThrow(FEE_ORDER_CHANGED_MESSAGE);
    });
  });

  describe('다시 요청', () => {
    const sent = () => world.notifications.sendToUser.mock.calls as unknown[][];

    it('같은 보류에서 하루 3번까지 보내고, 서울 날짜가 바뀌면 다시 보낼 수 있다', async () => {
      const orderId = await world.placeHeldOrder();
      for (const left of [2, 1, 0]) {
        await expect(request(orderId)).resolves.toEqual({ orderId, requestsLeftToday: left });
      }
      await expect(request(orderId)).rejects.toThrow(FEE_REQUEST_LIMIT_MESSAGE);
      expect(sent()).toHaveLength(3);
      expect(sent()[0]).toEqual([
        'u',
        'ORDER_REDELIVERY_PAYMENT_REQUESTED',
        { orderId: expect.any(String) },
        orderId,
        expect.any(String),
      ]);
      // 멱등 키가 겹치면 알림 서비스가 두 번째부터 보내지 않는다.
      expect(new Set(sent().map((call) => call[4])).size).toBe(3);
      expect(sellerView(orderId)['redeliveryFeeActions']).toEqual({
        canChangeAmount: true,
        canWaive: true,
        canRequestPayment: false,
        requestsLeftToday: 0,
      });

      nowMs = Date.parse('2027-01-26T15:00:00.000Z'); // 서울 1/27 00:00
      await expect(request(orderId)).resolves.toMatchObject({ requestsLeftToday: 2 });
    });

    it('금액을 고쳐도 같은 보류면 횟수를 이어서 센다', async () => {
      const orderId = await world.placeHeldOrder();
      await request(orderId);
      await change(orderId, 3000);
      await expect(request(orderId)).resolves.toMatchObject({ requestsLeftToday: 1 });
    });

    it.each(['2027-01-26T12:30:00.000Z', '2027-01-26T20:00:00.000Z'])(
      '밤 시간(%s)에도 보낸다',
      async (iso) => {
        const orderId = await world.placeHeldOrder();
        nowMs = Date.parse(iso);
        await request(orderId);
        expect(sent()).toHaveLength(1);
      },
    );

    it('두 번 겹쳐 눌러도 셈이 어긋나지 않는다', async () => {
      const orderId = await world.placeHeldOrder();
      const results = await Promise.all([request(orderId), request(orderId)]);
      expect(results.map((result) => result.requestsLeftToday).sort()).toEqual([1, 2]);
      expect(sent()).toHaveLength(2);
    });
  });

  describe('응답', () => {
    it('판매자 상세에만 할 수 있는 일을 싣고, 결제했거나 받지 않으면 바꿀 수 없게 답한다', async () => {
      const { orderId, paymentId } = await withOpenedCharge();
      const raw = () => ({
        ...world.order(orderId),
        id: orderId,
        redeliveryPayment: world.redeliveryPayment(orderId),
      });
      expect(sellerView(orderId)['redeliveryFeeActions']).toEqual({
        canChangeAmount: true,
        canWaive: true,
        canRequestPayment: true,
        requestsLeftToday: 3,
      });
      expect(projectSellerOrder(raw(), 'list')).not.toHaveProperty('redeliveryFeeActions');

      world.provider.set(paymentId, 'PAID');
      await world.webhook('Transaction.Paid', paymentId);
      expect(sellerView(orderId)['redeliveryFeeActions']).toMatchObject({
        canChangeAmount: false,
        canWaive: false,
        canRequestPayment: false,
      });
    });

    it('손님 응답에는 새 내부 칸이 없고 칸 모양도 그대로다', async () => {
      const { orderId } = await withOpenedCharge();
      const consumer = () =>
        projectConsumerOrder({
          ...world.order(orderId),
          id: orderId,
          redeliveryPayment: world.redeliveryPayment(orderId),
        });
      const keys = Object.keys(consumer()).sort();
      await request(orderId);
      await change(orderId, 3000);
      expect(Object.keys(consumer()).sort()).toEqual(keys);
      expect(consumer()['redeliveryPayment']).toEqual({
        required: true,
        holdAt: HELD_AT,
        chargeId: null,
        status: 'MISSING',
        canPay: true,
        paid: false,
        requiresRecovery: false,
      });
      await waive(orderId);
      expect(Object.keys(consumer()).sort()).toEqual(keys);
    });
  });

  it('청구를 만든 지 하루가 지나도 고칠 수 있다', async () => {
    const { orderId } = await withOpenedCharge();
    nowMs += 2 * DAY;
    await expect(change(orderId, 1)).resolves.toMatchObject({ redeliveryFee: 1 });
  });
});
