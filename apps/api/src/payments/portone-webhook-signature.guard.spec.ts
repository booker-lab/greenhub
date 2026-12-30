import { type ExecutionContext, Logger, UnauthorizedException } from '@nestjs/common';
import { OpsAlertService } from '../ops-alerts/ops-alert.service';
import type { PortoneClient } from './portone.client';
import {
  PortoneWebhookSignatureGuard,
  WEBHOOK_REJECTION_LOG_WINDOW_MS,
} from './portone-webhook-signature.guard';

type FakeRequest = {
  rawBody?: unknown;
  headers: Record<string, string | string[] | undefined>;
};

const RAW_BODY = Buffer.from('{"type":"Transaction.Paid"}', 'utf8');
const FIXED_NOW_MS = Date.parse('2026-10-12T00:00:00.000Z');

function contextFor(req: FakeRequest): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

function signedRequest(overrides: Partial<FakeRequest['headers']> = {}): FakeRequest {
  return {
    rawBody: RAW_BODY,
    headers: {
      'webhook-id': 'webhook-1',
      'webhook-timestamp': '1760227200',
      'webhook-signature': 'v1,signature',
      ...overrides,
    },
  };
}

describe('PortoneWebhookSignatureGuard', () => {
  let verifyWebhookSignature: jest.Mock;
  let guard: PortoneWebhookSignatureGuard;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    verifyWebhookSignature = jest.fn();
    guard = new PortoneWebhookSignatureGuard({
      verifyWebhookSignature,
    } as unknown as PortoneClient);
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW_MS);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('raw body와 세 헤더를 그대로 verifier에 넘기고 통과하면 true를 돌려준다', () => {
    expect(guard.canActivate(contextFor(signedRequest()))).toBe(true);

    expect(verifyWebhookSignature).toHaveBeenCalledWith(
      'webhook-1',
      '1760227200',
      RAW_BODY,
      'v1,signature',
    );
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['raw body 없음', { ...signedRequest(), rawBody: undefined }],
    ['raw body가 Buffer가 아님', { ...signedRequest(), rawBody: '{"type":"x"}' }],
    ['webhook-id 없음', signedRequest({ 'webhook-id': undefined })],
    ['webhook-timestamp 공백', signedRequest({ 'webhook-timestamp': '   ' })],
    ['webhook-signature 없음', signedRequest({ 'webhook-signature': undefined })],
    ['헤더가 문자열이 아님', signedRequest({ 'webhook-id': ['a', 'b'] })],
  ])('%s이면 verifier를 부르지 않고 401로 거부한다', (_label, req) => {
    expect(() => guard.canActivate(contextFor(req))).toThrow(
      new UnauthorizedException('웹훅 인증 정보가 누락되었습니다.'),
    );
    expect(verifyWebhookSignature).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith('webhook rejected: reason=missing_credentials');
  });

  it('verifier의 예외를 그대로 던지고 사유를 signature_mismatch로 남긴다', () => {
    const error = new UnauthorizedException('웹훅 서명이 올바르지 않습니다.');
    verifyWebhookSignature.mockImplementation(() => {
      throw error;
    });

    expect(() => guard.canActivate(contextFor(signedRequest()))).toThrow(error);
    expect(warnSpy).toHaveBeenCalledWith('webhook rejected: reason=signature_mismatch');
  });

  it('timestamp 오류는 timestamp_out_of_range로 남긴다', () => {
    verifyWebhookSignature.mockImplementation(() => {
      throw new UnauthorizedException('웹훅 timestamp가 올바르지 않습니다.');
    });

    expect(() => guard.canActivate(contextFor(signedRequest()))).toThrow(UnauthorizedException);
    expect(warnSpy).toHaveBeenCalledWith('webhook rejected: reason=timestamp_out_of_range');
  });

  it('같은 구간의 실패는 경고 한 줄로 모으고 다음 구간 첫 경고에 건수를 붙인다', () => {
    verifyWebhookSignature.mockImplementation(() => {
      throw new UnauthorizedException('웹훅 서명이 올바르지 않습니다.');
    });
    for (let index = 0; index < 3; index += 1) {
      expect(() => guard.canActivate(contextFor(signedRequest()))).toThrow(UnauthorizedException);
    }
    expect(warnSpy).toHaveBeenCalledTimes(1);

    (Date.now as jest.Mock).mockReturnValue(FIXED_NOW_MS + WEBHOOK_REJECTION_LOG_WINDOW_MS);
    expect(() => guard.canActivate(contextFor(signedRequest()))).toThrow(UnauthorizedException);

    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy.mock.calls[1][0]).toBe(
      'webhook rejected: reason=signature_mismatch suppressedSinceLastWarning=2',
    );
  });

  describe('서명이 맞지 않으면 운영 알림을 보낸다', () => {
    const HOUR_MS = 60 * 60_000;
    let now: number;
    let telegram: jest.Mock;
    let alertGuard: PortoneWebhookSignatureGuard;

    const mismatch = () => {
      throw new UnauthorizedException('웹훅 서명이 올바르지 않습니다.');
    };
    const flush = () => new Promise((resolve) => setImmediate(resolve));
    const reject = async (req = signedRequest()) => {
      expect(() => alertGuard.canActivate(contextFor(req))).toThrow(UnauthorizedException);
      await flush();
    };

    beforeEach(() => {
      now = FIXED_NOW_MS;
      telegram = jest.fn().mockResolvedValue({ ok: true, status: 200 });
      const values: Record<string, string> = {
        OPS_TELEGRAM_BOT_TOKEN: 'bot-token',
        OPS_TELEGRAM_CHAT_ID: 'chat-id',
      };
      const alerts = new OpsAlertService(
        { get: (key: string, fallback?: string) => values[key] ?? fallback } as never,
        telegram as never,
        () => now,
        async () => undefined,
      );
      alertGuard = new PortoneWebhookSignatureGuard(
        { verifyWebhookSignature } as unknown as PortoneClient,
        alerts,
      );
    });

    it('확인할 것만 적고 요청 값은 싣지 않는다', async () => {
      verifyWebhookSignature.mockImplementation(mismatch);
      await reject({
        rawBody: Buffer.from('{"data":{"paymentId":"private-payment"}}'),
        headers: {
          'webhook-id': 'private-id',
          'webhook-timestamp': '1760227200',
          'webhook-signature': 'v1,private-signature',
          'x-forwarded-for': '203.0.113.7',
        },
      });

      expect(telegram).toHaveBeenCalledTimes(1);
      const { text } = JSON.parse(telegram.mock.calls[0][1].body);
      expect(text).toMatch(/^🔴 그린러브 · 결제 웹훅 서명이 맞지 않음\n/);
      expect(text).toContain('PORTONE_WEBHOOK_SECRET');
      expect(text).toContain('V2 실연동');
      expect(text).not.toMatch(/private|1760227200|203\.0\.113\.7|whsec_/);
    });

    it('1시간에 한 번만 보낸다', async () => {
      verifyWebhookSignature.mockImplementation(mismatch);
      await reject();
      now += HOUR_MS - 1;
      await reject();
      expect(telegram).toHaveBeenCalledTimes(1);
      now += 1;
      await reject();
      expect(telegram).toHaveBeenCalledTimes(2);
    });

    it.each(['webhook-id', 'webhook-timestamp', 'webhook-signature'])(
      '%s가 없는 요청은 알리지 않는다',
      async (name) => {
        await reject(signedRequest({ [name]: undefined }));
        expect(telegram).not.toHaveBeenCalled();
      },
    );

    it('timestamp가 허용 범위 밖이거나 서명이 맞으면 알리지 않는다', async () => {
      verifyWebhookSignature.mockImplementationOnce(() => {
        throw new UnauthorizedException('웹훅 timestamp가 올바르지 않습니다.');
      });
      await reject();
      expect(alertGuard.canActivate(contextFor(signedRequest()))).toBe(true);
      await flush();
      expect(telegram).not.toHaveBeenCalled();
    });

    it.each([
      [
        '예외를 바로 던짐',
        () => {
          throw new Error('alert down');
        },
      ],
      ['거절됨', () => Promise.reject(new Error('alert down'))],
      ['끝나지 않음', () => new Promise<boolean>(() => undefined)],
    ])('알림이 %s이어도 응답은 그대로 401이다', async (_label, send) => {
      const error = new UnauthorizedException('웹훅 서명이 올바르지 않습니다.');
      verifyWebhookSignature.mockImplementation(() => {
        throw error;
      });
      const broken = new PortoneWebhookSignatureGuard(
        { verifyWebhookSignature } as unknown as PortoneClient,
        { send } as unknown as OpsAlertService,
      );
      expect(() => broken.canActivate(contextFor(signedRequest()))).toThrow(error);
      await flush();
    });
  });
});
