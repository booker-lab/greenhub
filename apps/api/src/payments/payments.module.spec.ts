import { ConfigService } from '@nestjs/config';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { FirestoreService } from '../firestore/firestore.service';
import { E2EPortoneClient } from './e2e-portone.client';
import { createPortoneProvider, PaymentsModule } from './payments.module';
import { PortoneClient } from './portone.client';

function config(values: Record<string, string>) {
  return new ConfigService(values);
}

// provider를 고르는 것만 본다. 대역도 결제를 조회할 때까지 Firestore를 읽지 않는다.
const firestore = {} as FirestoreService;

describe('결제 provider 선택 계약', () => {
  it('일반 실행은 기존 PortoneClient를 유지한다', () => {
    const provider = createPortoneProvider(
      config({
        NODE_ENV: 'development',
        ROUND_DIRECT_E2E_ENABLED: 'false',
        ROUND_DIRECT_E2E_PROVIDER_MODE: 'live',
      }),
      firestore,
    );
    expect(provider).toBeInstanceOf(PortoneClient);
    expect(provider).not.toBeInstanceOf(E2EPortoneClient);
  });

  it('검증된 비운영 stub mode에서만 E2EPortoneClient를 선택한다', () => {
    const provider = createPortoneProvider(
      config({
        NODE_ENV: 'test',
        RAILWAY_ENVIRONMENT_NAME: 'staging',
        ROUND_DIRECT_E2E_ENABLED: 'true',
        ROUND_DIRECT_E2E_ENV: 'preview',
        ROUND_DIRECT_E2E_PROVIDER_MODE: 'stub',
        ROUND_DIRECT_E2E_SHARED_SECRET: '비공개',
        ROUND_DIRECT_E2E_RUN_ID: 'task-6-7-run-001',
        FIREBASE_PROJECT_ID: 'green-staging-74557',
        ROUND_DIRECT_E2E_ALLOWED_FIREBASE_PROJECTS: 'green-staging-74557',
        ROUND_DIRECT_E2E_PORTONE_FIXTURES_JSON: '{}',
      }),
      firestore,
    );
    expect(provider).toBeInstanceOf(E2EPortoneClient);
  });

  it('PaymentsModule은 PortoneClient token을 factory provider로 한 번만 등록한다', () => {
    const providers = (Reflect.getMetadata(MODULE_METADATA.PROVIDERS, PaymentsModule) ?? []) as Array<
      Record<string, unknown>
    >;
    const matches = providers.filter((provider) => provider['provide'] === PortoneClient);
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      provide: PortoneClient,
      inject: [ConfigService, FirestoreService],
      useFactory: createPortoneProvider,
    });
  });

  it('운영 환경 stub 우회는 provider 생성 전에 실패한다', () => {
    expect(() =>
      createPortoneProvider(
        config({
          NODE_ENV: 'production',
          ROUND_DIRECT_E2E_ENABLED: 'true',
          ROUND_DIRECT_E2E_ENV: 'preview',
          ROUND_DIRECT_E2E_PROVIDER_MODE: 'stub',
          ROUND_DIRECT_E2E_SHARED_SECRET: '비공개',
        }),
        firestore,
      ),
    ).toThrow('운영 환경에서는 회차 E2E provider 대역을 사용할 수 없습니다.');
  });
});
