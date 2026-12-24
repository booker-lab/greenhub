import type { Order } from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import { orderAcquisitionLabel } from './acquisition-source';

const SNAPSHOT = {
  campaign: null,
  content: null,
  landingUrl: null,
  capturedAt: '2026-12-25T00:00:00.000Z',
} as const;

describe('주문 상세 온 곳', () => {
  it.each([
    ['carrot', '당근'],
    ['instagram', '인스타그램'],
    ['kakao', '카카오톡 채널'],
    ['direct', '직접 방문'],
    ['unknown', '알 수 없음'],
  ] as const)('%s는 %s으로 보인다', (acquisitionSource, label) => {
    expect(orderAcquisitionLabel({ acquisitionSource })).toBe(label);
  });

  it('예전 API 응답처럼 값이 없거나 모르는 값이면 알 수 없음이다', () => {
    expect(orderAcquisitionLabel({})).toBe('알 수 없음');
    expect(orderAcquisitionLabel({ acquisition: null })).toBe('알 수 없음');
    for (const value of ['tiktok', 'constructor', null, 3]) {
      expect(
        orderAcquisitionLabel({ acquisitionSource: value } as unknown as Pick<
          Order,
          'acquisitionSource'
        >),
      ).toBe('알 수 없음');
    }
  });

  it('관리자 겸직 계정이 받는 주문 원문에서도 온 곳을 읽는다', () => {
    expect(orderAcquisitionLabel({ acquisition: { source: 'kakao', ...SNAPSHOT } })).toBe(
      '카카오톡 채널',
    );
  });
});
