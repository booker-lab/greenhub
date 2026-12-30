import { type PortoneClient, PortoneError } from '../portone.client';
import { ProviderCancellationNotSettledError } from './provider-cancellation';

type PaymentData = Awaited<ReturnType<PortoneClient['getPayment']>>;

// 다시 결제되지 않는 한 돈이 잡히지 않는 끝난 상태. 이때만 주문이나 청구를 닫을 수 있다.
const ENDED_PROVIDER_STATUSES = new Set(['FAILED', 'CANCELLED']);

// 결제를 시작했지만 돈이 잡히지 않은 상태. 15분이 지나면 시간 초과로 닫고, 늦게 결제되면 10분 작업이 이어서 본다.
const UNPAID_PROVIDER_STATUSES = new Set(['READY', 'PAY_PENDING', 'VIRTUAL_ACCOUNT_ISSUED']);

/** 결제를 시작했지만 아직 돈이 잡히지 않았는지. 이 서버가 모르는 상태는 false라 결제가 없다고 보지 않는다. */
export function isUnpaidProviderPayment(payment: Pick<PaymentData, 'status'>): boolean {
  return UNPAID_PROVIDER_STATUSES.has(payment.status);
}

/** 결제 시도가 실패·취소로 끝났는지. 결제를 시도한 적이 없거나 진행 중이면 false다. */
export function isEndedProviderPayment(payment: Pick<PaymentData, 'status'>): boolean {
  return ENDED_PROVIDER_STATUSES.has(payment.status);
}

/**
 * PortOne이 지금 말하는 결제 상태.
 * - paid: 결제됐다. 확정 경로로 보낸다.
 * - ended: 실패·취소로 끝났다. 주문이나 청구를 닫아도 된다.
 * - open: 결제창이 열려 있거나 결과를 기다리는 중이거나 일부만 취소됐다. 닫지 않는다.
 * - unknown: 조회하지 못했거나 PortOne에 아직 결제가 없다. 닫지 않고 정기 작업에 맡긴다. `notFound`는 조회는 됐고
 *   결제를 시도한 적이 없는 경우다.
 */
export type ProviderPaymentOutcome =
  | { kind: 'paid'; payment: PaymentData }
  | { kind: 'ended'; status: string }
  | { kind: 'open'; status: string }
  | { kind: 'unknown'; label: string; notFound: boolean };

/**
 * 실패·취소 웹훅 한 통으로 주문이나 재배송비를 닫기 전에 묻는 공용 판단. 앞선 시도의 웹훅이 늦게 오거나 다시
 * 올 수 있어, 웹훅 종류가 아니라 이 결과를 따른다. 조회 오류를 던지지 않는다. 읽은 취소를 남기지 못한 오류는
 * 조회 실패가 아니므로 그대로 던진다(웹훅은 다시 받는다).
 * @param read 서비스마다 있는 공용 조회 함수(readProviderPayment). PortOne을 직접 읽으면 취소가 남지 않는다.
 */
export async function readProviderPaymentOutcome(
  read: () => Promise<PaymentData>,
): Promise<ProviderPaymentOutcome> {
  let payment: PaymentData;
  try {
    payment = await read();
  } catch (error) {
    if (error instanceof ProviderCancellationNotSettledError) throw error;
    return {
      kind: 'unknown',
      notFound:
        error instanceof PortoneError &&
        error.status === 404 &&
        error.type === 'PAYMENT_NOT_FOUND',
      label:
        error instanceof PortoneError
          ? `status=${error.status} type=${error.type}`
          : `error=${error instanceof Error ? error.name : 'unknown'}`,
    };
  }
  if (payment.status === 'PAID') return { kind: 'paid', payment };
  return isEndedProviderPayment(payment)
    ? { kind: 'ended', status: payment.status }
    : { kind: 'open', status: payment.status };
}
