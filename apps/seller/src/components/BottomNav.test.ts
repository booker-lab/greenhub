import { describe, expect, it } from 'vitest';
import {
  isNavItemActive,
  isSellerNavHidden,
  SELLER_BOTTOM_NAV_ITEMS,
  SELLER_SIDE_NAV_ITEMS,
  type SellerNavItem,
} from './nav-items';

const pairs = (items: readonly SellerNavItem[]) =>
  items.map(({ href, label }) => ({ href, label }));
const activeLabels = (items: readonly SellerNavItem[], pathname: string) =>
  items.filter((item) => isNavItemActive(pathname, item)).map(({ label }) => label);

describe('판매자 메뉴', () => {
  it('휴대폰 하단은 오늘·주문·상품·정산·더보기 순서와 경로를 고정한다', () => {
    expect(pairs(SELLER_BOTTOM_NAV_ITEMS)).toEqual([
      { href: '/', label: '오늘' },
      { href: '/orders', label: '주문' },
      { href: '/products', label: '상품' },
      { href: '/settlements', label: '정산' },
      { href: '/more', label: '더보기' },
    ]);
  });

  it('PC 왼쪽은 오늘·주문·판매 회차·상품·정산·가게 설정 순서와 경로를 고정한다', () => {
    expect(pairs(SELLER_SIDE_NAV_ITEMS)).toEqual([
      { href: '/', label: '오늘' },
      { href: '/orders', label: '주문' },
      { href: '/sale-rounds', label: '판매 회차' },
      { href: '/products', label: '상품' },
      { href: '/settlements', label: '정산' },
      { href: '/settings', label: '가게 설정' },
    ]);
  });

  // [주소, 하단에서 켜지는 메뉴, 왼쪽에서 켜지는 메뉴]
  it.each([
    ['/', '오늘', '오늘'],
    ['/prep', '오늘', '오늘'],
    ['/operations', '오늘', '오늘'],
    ['/orders', '주문', '주문'],
    ['/orders/order-a', '주문', '주문'],
    ['/products/new', '상품', '상품'],
    ['/settlements', '정산', '정산'],
    ['/sale-rounds', '더보기', '판매 회차'],
    ['/sale-rounds/round-a', '더보기', '판매 회차'],
    ['/more', '더보기', '가게 설정'],
    ['/settings', '더보기', '가게 설정'],
    ['/settings/payout-account', '더보기', '가게 설정'],
    ['/hubs/hub-a', '더보기', '가게 설정'],
    ['/reactions', '더보기', '가게 설정'],
  ])('%s 에서는 메뉴를 하나만 켠다', (pathname, bottom, side) => {
    expect(activeLabels(SELLER_BOTTOM_NAV_ITEMS, pathname)).toEqual([bottom]);
    expect(activeLabels(SELLER_SIDE_NAV_ITEMS, pathname)).toEqual([side]);
  });

  it.each(['/sale-rounds-archive', '/orders-preview', '/hubs-archive', '/settlements-old'])(
    '비슷한 접두사 경로 %s 를 메뉴 활성 상태로 잘못 판정하지 않는다',
    (pathname) => {
      expect(activeLabels(SELLER_BOTTOM_NAV_ITEMS, pathname)).toEqual([]);
      expect(activeLabels(SELLER_SIDE_NAV_ITEMS, pathname)).toEqual([]);
    },
  );

  it.each(['/login', '/onboarding', '/invite/token-a', '/admin'])(
    '%s 경로에서는 메뉴를 숨긴다',
    (pathname) => {
      expect(isSellerNavHidden(pathname)).toBe(true);
    },
  );

  it.each(['/', '/orders', '/settings', '/more'])('%s 경로에서는 메뉴를 보인다', (pathname) => {
    expect(isSellerNavHidden(pathname)).toBe(false);
  });
});
