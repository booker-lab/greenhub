import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CarrotLinksSection } from './RoundForm.sections';
import { SHARE_CHANNELS, ShareChannelTabs, withShareChannel } from './ShareChannel';

vi.mock('@/lib/market-price', () => ({}));

const REPRESENTATIVE = 'https://greenlove.co.kr/?round=round-a&utm_source=carrot';
const PRODUCT = 'https://greenlove.co.kr/products/product-a?round=round-a&utm_source=carrot';

describe('회차 공유 링크 수단', () => {
  it('당근·인스타그램·카카오톡 채널을 주고 당근이 처음이다', () => {
    expect(SHARE_CHANNELS).toEqual(['carrot', 'instagram', 'kakao']);
  });

  it.each([
    ['carrot', REPRESENTATIVE, PRODUCT],
    [
      'instagram',
      'https://greenlove.co.kr/?round=round-a&utm_source=instagram',
      'https://greenlove.co.kr/products/product-a?round=round-a&utm_source=instagram',
    ],
    [
      'kakao',
      'https://greenlove.co.kr/?round=round-a&utm_source=kakao',
      'https://greenlove.co.kr/products/product-a?round=round-a&utm_source=kakao',
    ],
  ] as const)('%s 링크는 회차를 지키고 온 곳만 바꾼다', (channel, representative, product) => {
    expect(withShareChannel(REPRESENTATIVE, channel)).toBe(representative);
    expect(withShareChannel(PRODUCT, channel)).toBe(product);
  });

  it('링크가 없으면 어느 수단에서도 없다', () => {
    expect(withShareChannel(null, 'kakao')).toBeNull();
  });

  it('수단을 누르면 그 값을 알린다', () => {
    const onChange = vi.fn();
    const tabs = ShareChannelTabs({ value: 'carrot', onChange }) as ReactElement<{
      value: string;
      tabs: { key: string; label: string }[];
      onChange: (key: string) => void;
    }>;
    expect(tabs.props.value).toBe('carrot');
    expect(tabs.props.tabs.map((tab) => tab.label)).toEqual([
      '당근',
      '인스타그램',
      '카카오톡 채널',
    ]);
    tabs.props.onChange('kakao');
    expect(onChange).toHaveBeenCalledWith('kakao');
  });

  it('처음에는 당근 링크만 상품마다 한 줄씩 보인다', () => {
    const html = renderToStaticMarkup(
      <CarrotLinksSection
        items={[
          {
            key: 'item-a',
            productId: 'product-a',
            name: '호접란 A',
            roundPrice: 39_000,
            saleLimitQuantity: 30,
            displayOrder: 0,
            roundNote: '',
          },
        ]}
        representativeUrl={REPRESENTATIVE}
        copyFeedback={null}
        busy={false}
        getProductLink={() => PRODUCT}
        onCopy={async () => {}}
      />,
    );
    expect(html).toContain('당근 대표 링크');
    expect(html).toContain('호접란 A 상품 링크');
    expect(html.match(/utm_source=carrot/g)).toHaveLength(2);
    expect(html).not.toMatch(/utm_source=(instagram|kakao)/);
  });
});
