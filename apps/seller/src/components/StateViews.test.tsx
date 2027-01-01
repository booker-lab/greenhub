import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ErrorState, isUnread } from './StateViews';

describe('읽지 못한 목록', () => {
  it('받은 적이 없는데 오류가 있으면 읽지 못한 것이다', () => {
    expect(isUnread('연결 실패', false)).toBe(true);
    // 앞서 받은 값이 있으면 그 값을 보이고, 오류가 없으면 정말 없는 것이다.
    expect(isUnread('연결 실패', true)).toBe(false);
    expect(isUnread(null, false)).toBe(false);
    expect(isUnread('', false)).toBe(false);
  });

  it('불러오지 못했다는 글과 다시 시도 버튼을 보인다', () => {
    const html = renderToStaticMarkup(
      <ErrorState text="주문을 불러오지 못했어요" onRetry={() => {}} />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('주문을 불러오지 못했어요');
    expect(html).toMatch(/<button[\s\S]*다시 시도[\s\S]*<\/button>/);
  });
});

// 화면은 '@/' alias와 여러 훅을 써서 직접 그리지 않고 배선만 고정한다.
describe('읽지 못한 목록을 없음이나 0으로 보이지 않는 화면', () => {
  const read = (file: string) => readFileSync(new URL(`../app/${file}`, import.meta.url), 'utf8');

  it('준비 물량은 회차와 주문을 모두 읽었을 때만 없다고 한다', () => {
    const page = read('prep/page.tsx');
    expect(page).toContain('isUnread(roundsError, rounds.length > 0)');
    expect(page).toContain('isUnread(error, hasLoaded && today.length + delayed.length > 0)');
    expect(page).toMatch(
      /!isConnecting &&\s+!roundsLoading &&\s+!readFailure &&\s+today\.length === 0/,
    );
  });

  it('주문 목록은 읽거나 찾지 못했으면 건수를 쓰지 않는다', () => {
    const page = read('orders/page.tsx');
    expect(page).toContain('const unread = isUnread(error, base.hasLoaded)');
    expect(page).toContain('const countUnknown = unread || (searching && serverSearch.error)');
    expect(page).toMatch(/const groupCount = [^;]*countUnknown \|\| [^;]*\? undefined/);
    expect(page).toMatch(/countUnknown\s+\? undefined\s+: priorityCounts\.deliveryHeld/);
  });

  it('회차 상세의 주문 건수는 주문과 같은 간격으로 다시 읽고, 읽지 못했으면 쓰지 않는다', () => {
    expect(read('sale-rounds/[id]/page.tsx')).toMatch(
      /\{ roundId: round\.id \},[\s\S]*?\{ pollIntervalMs: SELLER_ORDERS_POLL_INTERVAL_MS \}/,
    );
    expect(read('sale-rounds/[id]/RoundOrdersSection.tsx')).toMatch(
      /!waiting &&\s+!isUnread\(error, roundOrders\.length > 0\) && \(/,
    );
  });
});
