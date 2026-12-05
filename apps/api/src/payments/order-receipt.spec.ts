import { ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { PaymentsController } from './payments.controller';
import {
  PaymentsService,
  RECEIPT_LOOKUP_FAILED_CODE,
  RECEIPT_NOT_AVAILABLE_CODE,
  readReceiptUrl,
} from './payments.service';
import { PortoneError } from './portone.client';

// 주문 상세 "영수증 보기"(GET /payments/orders/:orderId/receipt) 계약(소비자 감사 빠진 기능 7순위).
// 주문자에게만 PG사 영수증 주소를 주고, 처음 찾은 주소만 결제 기록에 남긴다.

type Data = Record<string, any>;

const RECEIPT_URL = 'https://receipt.example.test/r/abc';

function makeService(payment: Data | null, portone: Data) {
  const records = new Map<string, Data>(payment ? [['payments/order-1', payment]] : []);
  const ref = {
    get: jest.fn(async () => {
      const data = records.get('payments/order-1') ?? null;
      return { exists: data !== null, data: () => data };
    }),
    update: jest.fn(async (data: Data) =>
      records.set('payments/order-1', { ...(records.get('payments/order-1') ?? {}), ...data }),
    ),
  };
  const firestore = { doc: jest.fn(() => ref) };
  const service = new PaymentsService(
    firestore as never,
    portone as never,
    {} as never,
    { refundByOrderId: jest.fn() } as never,
    { isOrderChargePaymentId: jest.fn().mockReturnValue(false) } as never,
    { createOrMergeIssue: jest.fn() } as never,
  );
  return { service, firestore, ref, records };
}

function basePayment(overrides: Data = {}) {
  return {
    id: 'order-1',
    orderId: 'order-1',
    userId: 'user-1',
    storeId: 'store-1',
    status: 'PAID',
    portonePaymentId: 'order-1',
    ...overrides,
  };
}

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as Error & { getResponse?: () => unknown };
  }
  throw new Error('거절되지 않았다');
}

describe('주문 영수증 조회', () => {
  it('JWT가 있어야 부를 수 있다', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      PaymentsController.prototype.getOrderReceipt,
    ) as unknown[];
    expect(guards).toContain(JwtAuthGuard);
  });

  it('PortOne 영수증 주소를 돌려주고 결제 기록에 남긴다', async () => {
    const portone = {
      getPayment: jest.fn(async () => ({ status: 'PAID', receiptUrl: RECEIPT_URL })),
    };
    const { service, ref, records } = makeService(basePayment(), portone);

    await expect(service.getOrderReceipt('order-1', 'user-1')).resolves.toEqual({
      receiptUrl: RECEIPT_URL,
    });
    expect(portone.getPayment).toHaveBeenCalledWith('order-1');
    expect(ref.update).toHaveBeenCalledWith({ receiptUrl: RECEIPT_URL });
    expect(records.get('payments/order-1')?.receiptUrl).toBe(RECEIPT_URL);
  });

  it('결제 기록에 남은 주소가 있으면 PortOne에 다시 묻지 않는다', async () => {
    const portone = { getPayment: jest.fn() };
    const { service, ref } = makeService(basePayment({ receiptUrl: RECEIPT_URL }), portone);

    await expect(service.getOrderReceipt('order-1', 'user-1')).resolves.toEqual({
      receiptUrl: RECEIPT_URL,
    });
    expect(portone.getPayment).not.toHaveBeenCalled();
    expect(ref.update).not.toHaveBeenCalled();
  });

  it('환불된 결제도 영수증 주소를 준다', async () => {
    const portone = {
      getPayment: jest.fn(async () => ({ status: 'CANCELLED', receiptUrl: RECEIPT_URL })),
    };
    const { service } = makeService(basePayment({ status: 'CANCELLED' }), portone);
    await expect(service.getOrderReceipt('order-1', 'user-1')).resolves.toEqual({
      receiptUrl: RECEIPT_URL,
    });
  });

  it('결제 기록이 없거나 주문 ID 형식이 틀리면 404이고 PortOne을 부르지 않는다', async () => {
    const portone = { getPayment: jest.fn() };
    const { service } = makeService(null, portone);
    await expect(service.getOrderReceipt('order-1', 'user-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.getOrderReceipt('../order-1', 'user-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(portone.getPayment).not.toHaveBeenCalled();
  });

  it('다른 사람의 결제는 403이고 PortOne을 부르지 않는다', async () => {
    const portone = { getPayment: jest.fn() };
    const { service } = makeService(basePayment({ receiptUrl: RECEIPT_URL }), portone);
    await expect(service.getOrderReceipt('order-1', 'user-2')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.getOrderReceipt('order-1', '')).rejects.toBeInstanceOf(ForbiddenException);
    expect(portone.getPayment).not.toHaveBeenCalled();
  });

  it.each([
    ['주소 없음', undefined],
    ['https가 아닌 주소', 'http://receipt.example.test/r/abc'],
    ['주소 형식 아님', 'not a url'],
  ])(
    'PortOne이 쓸 수 있는 주소를 주지 않으면(%s) 404 RECEIPT_NOT_AVAILABLE이고 기록하지 않는다',
    async (_label, receiptUrl) => {
      const portone = { getPayment: jest.fn(async () => ({ status: 'PAID', receiptUrl })) };
      const { service, ref } = makeService(basePayment(), portone);
      const error = await rejection(service.getOrderReceipt('order-1', 'user-1'));
      expect(error).toBeInstanceOf(NotFoundException);
      expect(error.getResponse?.()).toMatchObject({ code: RECEIPT_NOT_AVAILABLE_CODE });
      expect(ref.update).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['PortOne 오류', new PortoneError(500, 'INTERNAL', 'boom')],
    ['네트워크 오류', new TypeError('fetch failed')],
  ])(
    'PortOne 조회가 실패하면(%s) 503 RECEIPT_LOOKUP_FAILED이고 기록하지 않는다',
    async (_label, failure) => {
      const portone = { getPayment: jest.fn(async () => Promise.reject(failure)) };
      const { service, ref } = makeService(basePayment(), portone);
      const error = await rejection(service.getOrderReceipt('order-1', 'user-1'));
      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect(error.getResponse?.()).toMatchObject({ code: RECEIPT_LOOKUP_FAILED_CODE });
      expect(ref.update).not.toHaveBeenCalled();
    },
  );

  it('영수증 주소는 길이 상한 안의 https 주소만 받는다', () => {
    expect(readReceiptUrl(RECEIPT_URL)).toBe(RECEIPT_URL);
    expect(readReceiptUrl('javascript:alert(1)')).toBeNull();
    expect(readReceiptUrl('')).toBeNull();
    expect(readReceiptUrl(123)).toBeNull();
    expect(readReceiptUrl(`https://a.test/${'x'.repeat(2048)}`)).toBeNull();
  });
});
