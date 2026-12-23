import type { ConfigService } from '@nestjs/config';
import { getConfigValues, isProductionRuntime } from '../config/runtime-config';

/**
 * PortOne V2 결제 재조회 결과의 상점·통화·채널·금액 판정(2026-12-23 사용자 결정).
 *
 * PortOne V2 `PaidPayment`는 `storeId: string`, `currency: Currency`,
 * `channel: { type: 'LIVE' | 'TEST', ... }`, `amount: { total: number, ... }`를 필수 필드로 돌려준다
 * (PortOne V2 OpenAPI `PaidPayment`·`SelectedChannelType` 기준).
 *
 * 운영 runtime은 네 값을 모두 요구한다. 위에서부터 먼저 걸리는 것 하나로 정한다.
 * 1. `hold`: 상점이 다르거나, 값이 없거나, 채널이 LIVE도 TEST도 아니거나, 금액이 숫자가 아니다. 우리 결제라고
 *    확신할 수 없거나 얼마를 돌려줄지 몰라 확정도 환불도 하지 않는다. 설정을 고치면 정상 확정될 수 있어야 한다.
 * 2. `refund`: 우리 상점 결제인데 통화가 KRW가 아니거나 TEST 채널이다. 자동 환불한다.
 *
 * `PORTONE_STORE_ID`가 비어 있으면 상점이 같은지는 비교하지 않는다(값이 있는지는 본다).
 * 운영 판정은 `isProductionRuntime`만 따르고, 어떤 환경 변수로도 TEST 채널을 허용하지 않는다.
 *
 * 비운영 runtime(스테이징·E2E stub·로컬)은 TEST 채널을 허용하고 없는 값은 건너뛴다. 값이 있으면 통화와(설정된
 * 경우) 상점을 비교하고, 다르면 `refund`다.
 */
export const PORTONE_EXPECTED_CURRENCY = 'KRW';
export const PORTONE_LIVE_CHANNEL_TYPE = 'LIVE';
export const PORTONE_TEST_CHANNEL_TYPE = 'TEST';

export type PortonePaymentContextPolicy = {
  production: boolean;
  expectedStoreId: string | null;
};

export type PortonePaymentContextField = 'storeId' | 'currency' | 'channel.type' | 'amount.total';

export type PortonePaymentContextMismatch = {
  action: 'hold' | 'refund';
  field: PortonePaymentContextField;
  expected: string | null;
  actual: string | null;
};

export type PortonePaymentContextInput = {
  storeId?: unknown;
  currency?: unknown;
  channel?: { type?: unknown } | null;
  amount?: { total?: unknown } | null;
};

function readTrimmed(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function safeActual(value: string | null): string | null {
  return value === null ? null : value.replace(/[^\x21-\x7E]/g, '').slice(0, 80);
}

export function resolvePortonePaymentContextPolicy(
  values: Record<string, unknown>,
): PortonePaymentContextPolicy {
  return {
    production: isProductionRuntime(values),
    expectedStoreId: readTrimmed(values['PORTONE_STORE_ID']),
  };
}

/** Nest DI는 전역 ConfigService를 항상 주입한다. 직접 생성하는 테스트만 process.env를 쓴다. */
export function resolvePortonePaymentContextPolicyFromConfig(
  config?: ConfigService,
): PortonePaymentContextPolicy {
  return resolvePortonePaymentContextPolicy(
    config
      ? { ...getConfigValues(config), PORTONE_STORE_ID: config.get<string>('PORTONE_STORE_ID') }
      : process.env,
  );
}

export function findPortonePaymentContextMismatch(
  payment: PortonePaymentContextInput,
  policy: PortonePaymentContextPolicy,
): PortonePaymentContextMismatch | null {
  const { production, expectedStoreId } = policy;
  const storeId = readTrimmed(payment.storeId);
  const currency = readTrimmed(payment.currency);
  const channel = payment.channel;
  const channelType = channel && typeof channel === 'object' ? readTrimmed(channel.type) : null;

  const mismatch = (
    action: PortonePaymentContextMismatch['action'],
    field: PortonePaymentContextField,
    expected: string | null,
    actual: string | null,
  ): PortonePaymentContextMismatch => ({ action, field, expected, actual: safeActual(actual) });
  const storeDiffers = expectedStoreId !== null && storeId !== null && storeId !== expectedStoreId;
  const currencyDiffers = currency !== null && currency !== PORTONE_EXPECTED_CURRENCY;

  if (!production) {
    if (storeDiffers) return mismatch('refund', 'storeId', expectedStoreId, storeId);
    if (currencyDiffers) return mismatch('refund', 'currency', PORTONE_EXPECTED_CURRENCY, currency);
    return null;
  }

  if (storeId === null || storeDiffers) {
    return mismatch('hold', 'storeId', expectedStoreId, storeId);
  }
  if (currency === null) return mismatch('hold', 'currency', PORTONE_EXPECTED_CURRENCY, null);
  if (channelType !== PORTONE_LIVE_CHANNEL_TYPE && channelType !== PORTONE_TEST_CHANNEL_TYPE) {
    return mismatch('hold', 'channel.type', PORTONE_LIVE_CHANNEL_TYPE, channelType);
  }
  const total = payment.amount?.total;
  if (typeof total !== 'number' || !Number.isFinite(total)) {
    const readable = typeof total === 'string' || typeof total === 'number';
    return mismatch('hold', 'amount.total', null, readable ? String(total) : null);
  }
  if (currencyDiffers) return mismatch('refund', 'currency', PORTONE_EXPECTED_CURRENCY, currency);
  if (channelType === PORTONE_TEST_CHANNEL_TYPE) {
    return mismatch('refund', 'channel.type', PORTONE_LIVE_CHANNEL_TYPE, channelType);
  }
  return null;
}
