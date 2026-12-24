import { isAdminPath } from '../lib/admin-landing';

// 판매자 메뉴(ui-redesign-plan.md §2 Q14·§5.4). 휴대폰은 하단 다섯 칸, PC(1024px 이상)는 왼쪽 여섯 줄이다.
// 하단에 없는 판매 회차·가게 설정은 더보기에서 들어가고, PC에서는 왼쪽 메뉴에 바로 보인다.

export type SellerNavIconName =
  | 'today'
  | 'orders'
  | 'rounds'
  | 'products'
  | 'settlements'
  | 'settings'
  | 'more';

export interface SellerNavItem {
  href: string;
  label: string;
  icon: SellerNavIconName;
  /** 메뉴 주소 밖이지만 이 메뉴에서 들어가는 화면. */
  extraPaths?: readonly string[];
}

const TODAY: SellerNavItem = {
  href: '/',
  label: '오늘',
  icon: 'today',
  extraPaths: ['/prep', '/packing', '/operations'],
};
const ORDERS: SellerNavItem = { href: '/orders', label: '주문', icon: 'orders' };
const PRODUCTS: SellerNavItem = { href: '/products', label: '상품', icon: 'products' };
const SETTLEMENTS: SellerNavItem = { href: '/settlements', label: '정산', icon: 'settlements' };

export const SELLER_BOTTOM_NAV_ITEMS: readonly SellerNavItem[] = [
  TODAY,
  ORDERS,
  PRODUCTS,
  SETTLEMENTS,
  {
    href: '/more',
    label: '더보기',
    icon: 'more',
    extraPaths: ['/sale-rounds', '/settings', '/hubs', '/reactions'],
  },
];

export const SELLER_SIDE_NAV_ITEMS: readonly SellerNavItem[] = [
  TODAY,
  ORDERS,
  { href: '/sale-rounds', label: '판매 회차', icon: 'rounds' },
  PRODUCTS,
  SETTLEMENTS,
  {
    href: '/settings',
    label: '가게 설정',
    icon: 'settings',
    extraPaths: ['/more', '/hubs', '/reactions'],
  },
];

function matchesPath(pathname: string, base: string) {
  // 첫 화면('/')은 모든 주소의 앞부분이라 정확히 같을 때만 맞다고 본다.
  return pathname === base || (base !== '/' && pathname.startsWith(`${base}/`));
}

export function isNavItemActive(pathname: string, item: SellerNavItem) {
  return [item.href, ...(item.extraPaths ?? [])].some((base) => matchesPath(pathname, base));
}

/** 로그인·온보딩·운영 초대 화면과 어드민 콘솔(자체 메뉴)에서는 판매자 메뉴를 숨긴다. */
export function isSellerNavHidden(pathname: string) {
  const hiddenPaths = ['/login', '/onboarding', '/invite'];
  return hiddenPaths.some((p) => pathname.startsWith(p)) || isAdminPath(pathname);
}

const ICON_PATHS: Record<SellerNavIconName, string> = {
  today: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  orders: 'M5 6h14M5 12h14M5 18h9',
  rounds: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  products: 'M5 8h14l-1 12H6zM9 8a3 3 0 0 1 6 0',
  settlements: 'M3 6l4 13 5-13 5 13 4-13M3 11h18',
  settings: 'M12 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8M4 21c0-5 4-7 8-7s8 2 8 7',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
};

export function SellerNavIcon({ name, size = 24 }: { name: SellerNavIconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      // 점 세 개는 선이 짧아 굵게 그려야 다른 아이콘과 무게가 맞는다.
      strokeWidth={name === 'more' ? 3 : 1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="shrink-0"
    >
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}
