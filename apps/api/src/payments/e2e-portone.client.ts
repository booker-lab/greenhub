import { createHash, timingSafeEqual } from 'node:crypto';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { resolveE2EProviderMode } from '../common/e2e-provider-mode';
import { assertCancellationSucceeded, PortoneError } from './portone.client';

const ORDER_CHARGE_PAYMENT_ID_PREFIX = 'order-charge-';

// PortOne은 같은 멱등 키의 끝난 요청에 이 시간 동안 앞선 응답을 그대로 돌려준다.
const IDEMPOTENT_REPLY_MS = 3 * 60 * 60 * 1000;

type E2ERefundResult = 'success' | 'failure' | 'requested' | 'failed';

type E2EPaymentFixture = {
  amount: number;
  status?: 'PAID' | 'READY' | 'PENDING' | 'FAILED' | 'CANCELLED';
  lookupStatuses?: Array<'PAID' | 'READY' | 'PENDING' | 'FAILED' | 'CANCELLED'>;
  // failure는 요청 자체의 오류, requested·failed는 200으로 답한 취소의 상태다.
  refundResult?: E2ERefundResult;
  // 새 취소 요청마다 차례로 쓰는 결과. 끝까지 쓰면 마지막 값을 쓴다. 같은 키의 재요청은 새 요청이 아니다.
  refundResults?: E2ERefundResult[];
};

/** E2E 화면이 새로 만든 주문의 결제. 화면이 만든 주문은 ID를 미리 알 수 없어 고정 fixture로 둘 수 없다. */
type E2EOrderPayment = { amount: number; status: 'PAID' | 'CANCELLED' };
export type E2EOrderPaymentReader = (paymentId: string) => Promise<E2EOrderPayment | null>;

// 새 주문의 문서 ID(round-order-create.service stableId)와 회차 E2E fixture 가게 ID.
const CREATED_ORDER_ID_PATTERN = /^[a-f0-9]{32}$/;
const E2E_FIXTURE_STORE_ID_PATTERN = /^round-direct-e2e-[a-z0-9-]+-store$/;

type OrderDocumentReader = {
  doc(path: string): { get(): Promise<{ exists: boolean; data(): unknown }> };
};

/**
 * 회차 E2E fixture 가게의 주문만 주문 금액 그대로 결제된 것으로 답한다. 브라우저 대역(결제창)이 성공으로 끝난 뒤
 * 서버의 결제 확인·환불이 실제 코드로 이어지게 한다. 다른 가게의 주문은 실행 범위 밖이다.
 */
export function createE2EOrderPaymentReader(firestore: OrderDocumentReader): E2EOrderPaymentReader {
  return async (paymentId) => {
    if (!CREATED_ORDER_ID_PATTERN.test(paymentId)) return null;
    const snap = await firestore.doc(`orders/${paymentId}`).get();
    const order = snap.exists ? (snap.data() as Record<string, unknown>) : null;
    const amount = order?.['totalAmount'];
    if (
      typeof order?.['storeId'] !== 'string' ||
      !E2E_FIXTURE_STORE_ID_PATTERN.test(order['storeId']) ||
      typeof amount !== 'number'
    ) {
      return null;
    }
    return { amount, status: order['status'] === 'CANCELLED' ? 'CANCELLED' : 'PAID' };
  };
}

type PaymentData = {
  id: string;
  transactionId: string;
  amount: { total: number };
  status: string;
  method: { type: string };
};

type ProviderCall = {
  action: 'getPayment' | 'refund';
  paymentId: string;
  sequence: number;
  result: string;
};

function parseFixtures(raw: string): Record<string, E2EPaymentFixture> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('PortOne E2E fixture JSON을 해석할 수 없습니다.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('PortOne E2E fixture는 객체여야 합니다.');
  }
  return parsed as Record<string, E2EPaymentFixture>;
}

function secretMatches(received: string, expected: string): boolean {
  const receivedDigest = createHash('sha256').update(received).digest();
  const expectedDigest = createHash('sha256').update(expected).digest();
  return timingSafeEqual(receivedDigest, expectedDigest);
}

@Injectable()
export class E2EPortoneClient {
  private readonly runId: string;
  private readonly sharedSecret: string;
  private readonly fixtures: Record<string, E2EPaymentFixture>;
  private readonly lookupCounts = new Map<string, number>();
  private readonly cancelled = new Set<string>();
  private readonly refundCounts = new Map<string, number>();
  private readonly refundReplies = new Map<string, { result: E2ERefundResult; at: number }>();
  private readonly calls: ProviderCall[] = [];

  constructor(
    config: ConfigService,
    private readonly readOrderPayment: E2EOrderPaymentReader = async () => null,
  ) {
    const mode = resolveE2EProviderMode(config);
    if (!mode.enabled) {
      throw new Error('PortOne E2E 대역은 검증된 stub mode에서만 생성할 수 있습니다.');
    }
    this.runId = mode.runId;
    this.sharedSecret = config.get<string>('ROUND_DIRECT_E2E_SHARED_SECRET', '');
    this.fixtures = parseFixtures(
      config.get<string>('ROUND_DIRECT_E2E_PORTONE_FIXTURES_JSON', '{}'),
    );
  }

  verifyWebhookSignature(
    webhookId: string,
    webhookTimestamp: string,
    _rawBody: Buffer,
    signatureHeader: string,
  ): void {
    if (
      !webhookId.startsWith(`round-direct-e2e-${this.runId}-`) ||
      !/^[0-9]+$/.test(webhookTimestamp) ||
      !secretMatches(signatureHeader, this.sharedSecret)
    ) {
      throw new UnauthorizedException('E2E 웹훅 인증 정보가 올바르지 않습니다.');
    }
  }

  async getPayment(paymentId: string): Promise<PaymentData> {
    const fixture = await this.getFixture(paymentId);
    const count = this.lookupCounts.get(paymentId) ?? 0;
    const lookupStatuses = fixture.lookupStatuses ?? [];
    const status = this.cancelled.has(paymentId)
      ? 'CANCELLED'
      : (lookupStatuses[Math.min(count, lookupStatuses.length - 1)] ??
        fixture.status ??
        'PAID');
    this.lookupCounts.set(paymentId, count + 1);
    this.record('getPayment', paymentId, status);
    return {
      id: paymentId,
      transactionId: `e2e-${this.runId}-${count + 1}`,
      amount: { total: fixture.amount },
      status,
      method: { type: 'E2E_STUB' },
    };
  }

  async refund(
    paymentId: string,
    amount: number,
    _reason: string,
    idempotencyKey?: string,
  ): Promise<void> {
    const fixture = await this.getFixture(paymentId);
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > fixture.amount) {
      this.record('refund', paymentId, 'invalid_amount');
      throw new PortoneError(400, 'E2E_INVALID_REFUND_AMOUNT', 'E2E 환불 금액이 올바르지 않습니다.');
    }
    const result = this.nextRefundResult(paymentId, fixture, idempotencyKey);
    if (result === 'failure') {
      this.record('refund', paymentId, 'failure');
      throw new PortoneError(503, 'E2E_REFUND_FAILED', 'E2E 환불 실패 fixture입니다.');
    }
    if (result === 'requested' || result === 'failed') {
      this.record('refund', paymentId, result);
      assertCancellationSucceeded({ cancellation: { status: result.toUpperCase() } });
    }
    this.cancelled.add(paymentId);
    this.record('refund', paymentId, 'success');
  }

  private nextRefundResult(
    paymentId: string,
    fixture: E2EPaymentFixture,
    idempotencyKey: string | undefined,
  ): E2ERefundResult {
    const replyKey = `${paymentId}:${idempotencyKey ?? ''}`;
    const reply = this.refundReplies.get(replyKey);
    if (idempotencyKey && reply && Date.now() - reply.at < IDEMPOTENT_REPLY_MS) return reply.result;
    const count = this.refundCounts.get(paymentId) ?? 0;
    const results = fixture.refundResults ?? [];
    const result =
      results[Math.min(count, results.length - 1)] ?? fixture.refundResult ?? 'success';
    this.refundCounts.set(paymentId, count + 1);
    this.refundReplies.set(replyKey, { result, at: Date.now() });
    return result;
  }

  getCallEvidence(): readonly ProviderCall[] {
    return this.calls.map((call) => ({ ...call }));
  }

  private async getFixture(paymentId: string): Promise<E2EPaymentFixture> {
    // 재배송비 결제 ID는 `order-charge-{chargeId}`다. 접두어를 뗀 chargeId가 이번 실행 범위일 때만
    // 같은 fixture 규칙으로 다룬다(웹훅 밖 재배송비 확인 경로도 실행 범위 밖 결제에는 닿지 않는다).
    const scopedId = paymentId.startsWith(ORDER_CHARGE_PAYMENT_ID_PREFIX)
      ? paymentId.slice(ORDER_CHARGE_PAYMENT_ID_PREFIX.length)
      : paymentId;
    if (!scopedId.startsWith(`round-direct-e2e-${this.runId}-`)) {
      const orderPayment = await this.readOrderPayment(paymentId);
      if (orderPayment) return orderPayment;
      throw new PortoneError(404, 'E2E_PAYMENT_OUT_OF_SCOPE', 'E2E 실행 범위 밖 결제입니다.');
    }
    const fixture = this.fixtures[paymentId];
    if (
      !fixture ||
      !Number.isSafeInteger(fixture.amount) ||
      fixture.amount <= 0
    ) {
      throw new PortoneError(404, 'PAYMENT_NOT_FOUND', 'E2E 결제 fixture를 찾을 수 없습니다.');
    }
    return fixture;
  }

  private record(action: ProviderCall['action'], paymentId: string, result: string): void {
    this.calls.push({
      action,
      paymentId,
      sequence: this.calls.length + 1,
      result,
    });
  }
}
