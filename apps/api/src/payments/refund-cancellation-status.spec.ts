// PortOne 취소 응답(200)의 cancellation.status가 SUCCEEDED일 때만 환불이 끝난 것으로 본다.
import { Logger } from '@nestjs/common';
import {
  createRoundPaymentWorld,
  type RoundPaymentWorld,
} from '../../test/helpers/round-payment-world';
import {
  PORTONE_CANCELLATION_NOT_CONFIRMED_TYPE,
  PortoneClient,
  PortoneError,
} from './portone.client';

const NOT_CONFIRMED = { type: PORTONE_CANCELLATION_NOT_CONFIRMED_TYPE };

describe('PortOne 취소 응답 상태', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    for (const method of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, method).mockImplementation(() => undefined);
    }
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  const client = () =>
    new PortoneClient({ get: (_key: string, fallback?: unknown) => fallback } as never);
  const respond = (body: string) => {
    global.fetch = jest.fn().mockImplementation(async () => new Response(body, { status: 200 }));
  };

  it('SUCCEEDED면 끝난다', async () => {
    respond(JSON.stringify({ cancellation: { status: 'SUCCEEDED' } }));
    await expect(client().refund('payment-1', 100, '사유')).resolves.toBeUndefined();
  });

  it.each([
    ['REQUESTED', JSON.stringify({ cancellation: { status: 'REQUESTED' } })],
    ['FAILED', JSON.stringify({ cancellation: { status: 'FAILED' } })],
    ['모르는 상태', JSON.stringify({ cancellation: { status: 'NEW_STATUS' } })],
    ['상태 없음', '{}'],
    ['본문 없음', ''],
  ])('%s면 결과를 모르는 것으로 던진다', async (_label, body) => {
    respond(body);
    await expect(client().refund('payment-1', 100, '사유')).rejects.toMatchObject(NOT_CONFIRMED);
  });

  describe('환불 흐름', () => {
    let world: RoundPaymentWorld;
    beforeEach(() => {
      world = createRoundPaymentWorld();
    });
    const cancel = (orderId: string) =>
      world.lifecycle.cancelByConsumer({ storeId: 's', orderId, userId: 'u' });
    const notConfirmed = async () => {
      throw new PortoneError(502, PORTONE_CANCELLATION_NOT_CONFIRMED_TYPE, '취소 확인 전');
    };

    it('접수만 된 취소는 완료로 적지 않고, 다음 시도가 PortOne을 다시 읽어 요청 없이 끝낸다', async () => {
      const orderId = await world.placePaidOrder();
      world.portone.refund.mockImplementationOnce(notConfirmed);

      await expect(cancel(orderId)).rejects.toMatchObject(NOT_CONFIRMED);
      expect(world.occ.getData(`payments/${orderId}`)).toMatchObject({
        status: 'PAID',
        refundedAt: null,
        refundClaim: { status: 'UNKNOWN' },
      });
      expect(world.order(orderId)).toMatchObject({
        status: 'ACCEPTED',
        cancellation: { status: 'REFUND_FAILED' },
      });
      expect(world.issues('AUTO_REFUND_FAILED')).toHaveLength(1);

      world.provider.set(orderId, 'CANCELLED');
      await cancel(orderId);
      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      expect(world.occ.getData(`payments/${orderId}`)).toMatchObject({ status: 'CANCELLED' });
      expect(world.order(orderId)['status']).toBe('CANCELLED');
    });

    it('취소가 아직 끝나지 않았으면 같은 환불 키로만 다시 요청한다', async () => {
      const orderId = await world.placePaidOrder();
      world.portone.refund.mockImplementationOnce(notConfirmed);
      await expect(cancel(orderId)).rejects.toMatchObject(NOT_CONFIRMED);

      await cancel(orderId);

      const keys = world.portone.refund.mock.calls.map((call) => call[3]);
      expect(keys).toHaveLength(2);
      expect(keys[1]).toBe(keys[0]);
    });
  });
});
