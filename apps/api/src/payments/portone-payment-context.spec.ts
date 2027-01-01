import type { ConfigService } from '@nestjs/config';
import { resolveE2EProviderMode } from '../common/e2e-provider-mode';
import {
  findPortonePaymentContextMismatch,
  resolvePortonePaymentContextPolicy,
  resolvePortonePaymentContextPolicyFromConfig,
} from './portone-payment-context';

const livePayment = {
  storeId: 'store-portone-live',
  currency: 'KRW',
  channel: { type: 'LIVE' },
  amount: { total: 30000 },
};

describe('PortOne 결제 상점·통화·채널 확인 정책', () => {
  it.each([
    [{ RAILWAY_ENVIRONMENT_NAME: 'production' }, true],
    [{ RAILWAY_ENVIRONMENT_NAME: 'staging', NODE_ENV: 'production' }, false],
    [{ VERCEL_ENV: 'preview' }, false],
    [{ NODE_ENV: 'production' }, true],
    [{ NODE_ENV: 'test' }, false],
    [{ VERCEL_ENV: 'production', NODE_ENV: 'development' }, true],
    [{ RAILWAY_ENVIRONMENT_NAME: 'production', NODE_ENV: 'development' }, true],
  ])('%j 운영 여부는 isProductionRuntime을 따른다', (values, production) => {
    expect(resolvePortonePaymentContextPolicy(values)).toEqual({
      expectedStoreId: null,
      production,
    });
  });

  it('PORTONE_STORE_ID는 앞뒤 공백을 제거해 쓴다', () => {
    expect(
      resolvePortonePaymentContextPolicy({ PORTONE_STORE_ID: '  store-portone-live ' })
        .expectedStoreId,
    ).toBe('store-portone-live');
  });

  it('ConfigService가 주입되면 운영 표식과 PORTONE_STORE_ID를 설정에서 읽는다', () => {
    const values: Record<string, string> = {
      RAILWAY_ENVIRONMENT_NAME: 'production',
      PORTONE_STORE_ID: 'store-portone-live',
    };
    const config = { get: (key: string) => values[key] } as unknown as ConfigService;
    expect(resolvePortonePaymentContextPolicyFromConfig(config)).toEqual({
      expectedStoreId: 'store-portone-live',
      production: true,
    });
  });

  it('직접 생성한 테스트처럼 설정이 없으면 단위 테스트의 비운영 process.env를 쓴다', () => {
    expect(resolvePortonePaymentContextPolicyFromConfig(undefined)).toMatchObject({
      production: false,
    });
  });
});

describe('PortOne 결제 상점·통화·채널 비교', () => {
  const production = resolvePortonePaymentContextPolicy({
    RAILWAY_ENVIRONMENT_NAME: 'production',
    PORTONE_STORE_ID: 'store-portone-live',
  });
  const staging = resolvePortonePaymentContextPolicy({
    RAILWAY_ENVIRONMENT_NAME: 'staging',
    PORTONE_STORE_ID: 'store-portone-live',
  });

  it('운영 LIVE·KRW·설정 상점 결제는 통과한다', () => {
    expect(findPortonePaymentContextMismatch(livePayment, production)).toBeNull();
  });

  it.each([
    [{ channel: { type: 'TEST' } }, 'channel.type', 'TEST'],
    [{ currency: 'USD' }, 'currency', 'USD'],
    [{ currency: 'USD', channel: { type: 'TEST' } }, 'currency', 'USD'],
  ])('운영 %j 결제는 환불한다', (override, field, actual) => {
    expect(findPortonePaymentContextMismatch({ ...livePayment, ...override }, production)).toEqual(
      expect.objectContaining({ action: 'refund', field, actual }),
    );
  });

  it.each([
    [{ storeId: 'store-other' }, 'storeId', 'store-other'],
    [{ storeId: undefined }, 'storeId', null],
    [{ storeId: '  ' }, 'storeId', null],
    [{ currency: undefined }, 'currency', null],
    [{ channel: undefined }, 'channel.type', null],
    [{ channel: null }, 'channel.type', null],
    [{ channel: { type: 'SANDBOX' } }, 'channel.type', 'SANDBOX'],
    [{ channel: { type: 'test' } }, 'channel.type', 'test'],
    [{ amount: undefined }, 'amount.total', null],
    [{ amount: {} }, 'amount.total', null],
    [{ amount: { total: Number.NaN } }, 'amount.total', 'NaN'],
    [{ amount: { total: '30000' } }, 'amount.total', '30000'],
    // 환불 조건과 겹쳐도 멈춤이 먼저다.
    [{ channel: { type: 'TEST' }, amount: {} }, 'amount.total', null],
    [{ storeId: 'store-other', channel: { type: 'TEST' } }, 'storeId', 'store-other'],
    [{ storeId: undefined, currency: 'USD' }, 'storeId', null],
    [{ currency: undefined, channel: { type: 'TEST' } }, 'currency', null],
    [{ currency: 'USD', channel: undefined }, 'channel.type', null],
  ])('운영 %j 결제는 멈춘다', (override, field, actual) => {
    expect(findPortonePaymentContextMismatch({ ...livePayment, ...override }, production)).toEqual(
      expect.objectContaining({ action: 'hold', field, actual }),
    );
  });

  it('운영에서 PORTONE_STORE_ID가 없으면 같은 상점인지만 건너뛰고 나머지는 계속 요구한다', () => {
    const policy = resolvePortonePaymentContextPolicy({ RAILWAY_ENVIRONMENT_NAME: 'production' });
    const find = (override: Record<string, unknown>) =>
      findPortonePaymentContextMismatch({ ...livePayment, ...override }, policy);
    expect(find({ storeId: 'store-other' })).toBeNull();
    expect(find({ storeId: undefined })).toEqual(expect.objectContaining({ action: 'hold' }));
    expect(find({ channel: { type: 'TEST' } })).toEqual(
      expect.objectContaining({ action: 'refund' }),
    );
  });

  it('스테이징은 TEST 채널과 필드 없는 stub 응답을 허용한다', () => {
    expect(
      findPortonePaymentContextMismatch({ ...livePayment, channel: { type: 'TEST' } }, staging),
    ).toBeNull();
    expect(findPortonePaymentContextMismatch({}, staging)).toBeNull();
  });

  it('스테이징도 값이 있으면 상점과 통화를 비교한다', () => {
    expect(
      findPortonePaymentContextMismatch({ ...livePayment, storeId: 'store-other' }, staging),
    ).toEqual(expect.objectContaining({ action: 'refund', field: 'storeId' }));
    expect(findPortonePaymentContextMismatch({ ...livePayment, currency: 'USD' }, staging)).toEqual(
      expect.objectContaining({ action: 'refund', field: 'currency' }),
    );
  });
});

// 원격 회차 E2E(스테이징 API)와 가짜 PortOne은 상점·통화·채널 값을 주지 않는다. 운영으로 판정되면 모두 멈춘다.
describe('회차 E2E 가짜 PortOne과 운영 판정', () => {
  const environments = ['', 'production', 'staging'];
  const cases = environments.flatMap((greenhub) =>
    environments.flatMap((vercel) =>
      ['', 'production', 'test', 'development'].map((node) => [greenhub, vercel, node] as const),
    ),
  );

  it.each(cases)(
    '배포 환경 "%s"·VERCEL_ENV "%s"·NODE_ENV "%s"에서 둘이 함께 켜지지 않는다',
    (greenhub, vercel, node) => {
      const values: Record<string, string> = {
        RAILWAY_ENVIRONMENT_NAME: greenhub,
        VERCEL_ENV: vercel,
        NODE_ENV: node,
        ROUND_DIRECT_E2E_ENABLED: 'true',
        ROUND_DIRECT_E2E_PROVIDER_MODE: 'stub',
        ROUND_DIRECT_E2E_ENV: 'preview',
        ROUND_DIRECT_E2E_SHARED_SECRET: 'secret',
        ROUND_DIRECT_E2E_RUN_ID: 'local-run-0001',
        FIREBASE_PROJECT_ID: 'greenhub-round-direct-e2e',
        ROUND_DIRECT_E2E_ALLOWED_FIREBASE_PROJECTS: 'greenhub-round-direct-e2e',
      };
      const config = {
        get: (key: string, fallback?: string) => values[key] ?? fallback,
      } as unknown as ConfigService;
      const { production } = resolvePortonePaymentContextPolicyFromConfig(config);
      let stub = false;
      try {
        stub = resolveE2EProviderMode(config).enabled;
      } catch {
        // 운영 표식이 하나라도 있으면 가짜 PortOne이 기동을 거부한다.
      }

      expect(production && stub).toBe(false);
      // 원격 회차 E2E가 쓰는 스테이징 배포는 NODE_ENV와 상관없이 가짜 PortOne이고 비운영이다.
      if (greenhub === 'staging' && !vercel) expect({ production, stub }).toEqual({ production: false, stub: true });
    },
  );
});
