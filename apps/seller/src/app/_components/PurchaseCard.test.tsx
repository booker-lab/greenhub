import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildPurchaseProgress } from '../../lib/purchase-progress';
import { PurchaseCard } from './PurchaseCard';

const LINES = [
  { productId: 'product-1', productName: '빅립', orderedQuantity: 4 },
  { productId: 'product-2', productName: '만천홍', orderedQuantity: 2 },
];
const HOUR = 3_600_000;

const render = (
  bought: Record<string, number>,
  {
    auctionInHours = 5,
    lines = LINES as typeof LINES | null,
    unsaved = false,
    failed = false,
    readAt = null as number | null,
  } = {},
) =>
  renderToStaticMarkup(
    <PurchaseCard
      auctionAt={new Date(Date.now() + auctionInHours * HOUR).toISOString()}
      deliveryStartAt="2026-10-02T11:00:00.000Z"
      beforeAuction={auctionInHours > 0}
      progress={lines && buildPurchaseProgress(lines, bought)}
      readAt={readAt}
      images={{ 'product-1': null, 'product-2': null }}
      unsaved={unsaved}
      failed={failed}
      onRetry={() => {}}
      onBought={() => {}}
      shortageHref={(productId) => `/shortage/${productId}`}
    />,
  );

describe('오늘 카드 — 산 꽃 적기', () => {
  it('경매 전의 큰 버튼은 "산 꽃 적기"다', () => {
    const html = render({});
    expect(html).toContain('경매에서 살 꽃 6개');
    expect(html).toMatch(/<button[^>]*min-h-\[54px\][^>]*><span[^>]*>산 꽃 적기</);
    expect(html).toContain('5단계 중 2단계 꽃 사기');
  });

  it('경매 시각이 지나도 다 사기 전에는 산 꽃을 적는다', () => {
    const html = render({}, { auctionInHours: -1 });
    expect(html).toContain('산 꽃 적기');
    expect(html).not.toContain('포장할 꽃');
  });

  it('적기 시작하면 품목마다 −/+와 숫자 칸, "다 샀어요"와 남은 개수가 보인다', () => {
    const html = render({ 'product-1': 3 });
    expect(html).toContain('더 살 꽃 3개');
    expect(html).toContain('1개 더');
    expect(html).toContain('aria-label="빅립 하나 빼기"');
    expect(html).toContain('aria-label="빅립 하나 더하기"');
    expect(html).toMatch(/<input[^>]*aria-label="빅립 산 개수"[^>]*value="3"/);
    expect(html.match(/aria-label="[^"]+ 다 샀어요"/g)).toHaveLength(2);
    expect(html).not.toContain('산 꽃 적기');
  });

  it('다 사면 경매 시각 전이라도 포장이 다음 할 일이고, 산 개수를 다시 고칠 수 있다', () => {
    const html = render({ 'product-1': 4, 'product-2': 2 });
    expect(html).toContain('포장할 꽃 6개');
    expect(html).toContain('5단계 중 3단계 포장·준비');
    expect(html).toContain('산 꽃 고치기');
  });

  it('덜 산 품목에만 "이 꽃을 구할 수 없어요"가 있고 그 꽃이 든 주문으로 간다', () => {
    const html = render({ 'product-1': 4, 'product-2': 1 });
    expect(html.match(/이 꽃을 구할 수 없어요<\/span>/g)).toHaveLength(1);
    expect(html).toContain('href="/shortage/product-2"');
  });

  it('필요한 것보다 많이 샀으면 남는 개수를 알린다', () => {
    expect(render({ 'product-1': 6, 'product-2': 2 })).toContain('2개 남아요');
  });

  it('개수를 언제 읽은 것인지 보인다', () => {
    expect(render({}, { readAt: Date.parse('2026-10-01T02:05:00.000Z') })).toContain(
      '주문 10월 1일 11:05 기준',
    );
    expect(render({})).not.toContain('기준');
  });

  it('이 기기에 저장하지 못하면 그렇다고 알린다', () => {
    expect(render({ 'product-1': 3 }, { unsaved: true })).toContain('저장하지 못했어요');
    expect(render({ 'product-1': 3 })).not.toContain('저장하지 못했어요');
  });

  it('품목을 받지 못했으면 적을 수 없고 다시 불러오게 한다', () => {
    expect(render({}, { lines: null })).not.toContain('산 꽃 적기');
    const html = render({}, { lines: null, failed: true });
    expect(html).toContain('품목을 불러오지 못했어요');
    expect(html).toContain('다시 불러오기');
  });
});
