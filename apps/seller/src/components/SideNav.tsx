'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  isNavItemActive,
  isSellerNavHidden,
  SELLER_SIDE_NAV_ITEMS,
  SellerNavIcon,
} from './nav-items';

/** PC(1024px 이상) 왼쪽 메뉴. 폭은 --side-nav-width(216px)이고 AppShell이 본문을 그만큼 민다. */
export default function SideNav() {
  const pathname = usePathname();

  if (isSellerNavHidden(pathname)) return null;

  return (
    <nav
      aria-label="판매자 메뉴"
      className="fixed inset-y-0 left-0 z-40 hidden w-(--side-nav-width) flex-col overflow-y-auto bg-card px-3.5 py-6 lg:flex"
    >
      <Link
        href="/"
        className="mb-4 flex min-h-11 items-center px-3.5 font-brand text-[23px] font-extrabold text-(--nav-on-text) no-underline"
      >
        Green Love
      </Link>
      {SELLER_SIDE_NAV_ITEMS.map((item) => {
        const active = isNavItemActive(pathname, item);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={`flex min-h-12 items-center gap-3 rounded-[14px] px-3.5 text-base font-bold no-underline outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
              active
                ? 'bg-(--nav-on) text-(--nav-on-text)'
                : 'text-muted-foreground hover:bg-(--color-surface-muted)'
            }`}
          >
            <SellerNavIcon name={item.icon} size={22} />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
