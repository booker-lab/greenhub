'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  isNavItemActive,
  isSellerNavHidden,
  SELLER_BOTTOM_NAV_ITEMS,
  SellerNavIcon,
} from './nav-items';

/** 휴대폰·태블릿 하단 메뉴. 1024px부터는 왼쪽 메뉴(SideNav)가 대신한다. */
export default function BottomNav() {
  const pathname = usePathname();

  if (isSellerNavHidden(pathname)) return null;

  return (
    <nav
      aria-label="판매자 메뉴"
      className="fixed inset-x-0 bottom-0 z-50 flex h-[calc(var(--bottom-nav-height)+env(safe-area-inset-bottom))] justify-center bg-card pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <div className="flex w-full max-w-[560px]">
        {SELLER_BOTTOM_NAV_ITEMS.map((item) => {
          const active = isNavItemActive(pathname, item);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={`flex flex-1 flex-col items-center justify-center gap-0.5 text-xs no-underline outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
                active ? 'font-extrabold text-(--nav-on-text)' : 'font-normal text-muted-foreground'
              }`}
            >
              <SellerNavIcon name={item.icon} />
              {item.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
