import { CONSUMER_APP_ORIGIN, PRODUCT_PREVIEW_READY } from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import {
  isPreviewReadyMessage,
  productPreviewUrl,
  resolveConsumerAppOrigin,
} from './consumer-preview';

describe('미리보기로 여는 손님 앱', () => {
  it('환경 변수가 없으면 운영 손님 앱이다', () => {
    expect(resolveConsumerAppOrigin(undefined)).toBe(CONSUMER_APP_ORIGIN);
    expect(productPreviewUrl(CONSUMER_APP_ORIGIN)).toBe('https://greenlove.co.kr/preview/product');
  });

  it('화면 확인 도구의 로컬·Tailscale 주소만 받고 나머지는 무시한다', () => {
    expect(resolveConsumerAppOrigin('http://127.0.0.1:3201/')).toBe('http://127.0.0.1:3201');
    expect(resolveConsumerAppOrigin('http://100.68.1.2:3301')).toBe('http://100.68.1.2:3301');
    for (const value of [
      '',
      'https://evil.test',
      'https://127.0.0.1.evil.test',
      'http://100.200.1.2',
      'javascript:alert(1)',
      "http://localhost'; script-src *",
    ]) {
      expect(resolveConsumerAppOrigin(value)).toBe(CONSUMER_APP_ORIGIN);
    }
  });

  it('출처와 보낸 창이 모두 맞는 준비 신호만 받는다', () => {
    const frame = {} as Window;
    const event = {
      data: { type: PRODUCT_PREVIEW_READY },
      origin: CONSUMER_APP_ORIGIN,
      source: frame,
    };
    expect(isPreviewReadyMessage(event, frame, CONSUMER_APP_ORIGIN)).toBe(true);
    for (const wrong of [
      { ...event, origin: 'https://evil.test' },
      { ...event, source: {} as Window },
      { ...event, data: { type: 'other' } },
      { ...event, data: null },
    ]) {
      expect(isPreviewReadyMessage(wrong, frame, CONSUMER_APP_ORIGIN)).toBe(false);
    }
    expect(isPreviewReadyMessage({ ...event, source: null }, null, CONSUMER_APP_ORIGIN)).toBe(
      false,
    );
  });
});
