'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { isAdminPath } from '../lib/admin-landing';
import { isSellerNavHidden } from './nav-items';
import SideNav from './SideNav';

/** 어드민 콘솔(/admin)은 자체 메뉴와 배치를 쓴다. */
export { isAdminPath };

/** 화면 틀. 판매자 화면은 PC(1024px 이상)에서 왼쪽 메뉴 폭만큼 본문을 민다. 본문 폭은 화면마다 정한다. */
export default function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const admin = isAdminPath(pathname);
  const withSideNav = !isSellerNavHidden(pathname);

  return (
    <>
      <SideNav />
      <div
        className={`relative min-h-dvh ${admin ? 'bg-(--color-bg)' : 'bg-frame'} ${withSideNav ? 'lg:ml-(--side-nav-width)' : ''}`}
      >
        {children}
      </div>
    </>
  );
}
