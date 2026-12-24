'use client';

import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@greenhub/ui/components/sheet';
import { Menu, Search, Store } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { SELLER_HOME_PATH } from '@/lib/admin-landing';
import { ORDER_SEARCH_PATH } from '../search/_lib';
import { AdminLogoutButton } from './AdminLogoutButton';
import { AdminNav } from './AdminNav';
import { ADMIN_CONTROLS } from './adminList';
import { AdminWorkContext } from './adminWorkContext';
import type { AdminNavGroup } from './navItems';
import { useAdminWorkQueue } from './useAdminWorkQueue';
import { countAdminWork } from './workQueue';

// 어드민 틀(ui-redesign-plan.md §5.6·§5.7): 1024px 이상은 판매자와 같은 216px 흰 왼쪽 메뉴와 넓은 본문,
// 그보다 좁으면 위쪽 막대의 메뉴 버튼이 같은 메뉴를 왼쪽 시트로 연다.

function Brand() {
  return (
    <span className="flex items-baseline gap-2">
      <span className="font-brand text-[23px] leading-[1.4] font-extrabold text-(--nav-on-text)">
        Green Love
      </span>
      {/* 접근성 이름이 "Green Love운영"으로 붙지 않게 공백 글자를 둔다(flex 안 공백은 그리지 않아 모양은 같다). */}{' '}
      <span className="text-sm font-bold text-foreground">운영</span>
    </span>
  );
}

function SellerLink() {
  return (
    <a
      href={SELLER_HOME_PATH}
      className="flex min-h-11 items-center gap-3 rounded-[14px] px-3.5 text-sm font-bold text-muted-foreground no-underline hover:bg-(--color-surface-muted)"
    >
      <Store className="size-5 shrink-0" aria-hidden />
      판매자 화면으로
    </a>
  );
}

export function AdminShell({
  groups,
  showSellerLink,
  children,
}: {
  groups: AdminNavGroup[];
  /** 겸직 계정(어드민 + 자기 store 보유)만 셀러 화면 복귀 링크를 둔다 (#CL-52). */
  showSellerLink: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { queue, loading, error, reload } = useAdminWorkQueue(pathname);
  // 마지막 읽기가 실패하면 메뉴에는 옛 수를 쓰지 않는다(첫 화면은 언제 읽은 값인지 함께 보인다).
  const counts = useMemo(
    () => (queue && error === null ? countAdminWork(queue) : {}),
    [queue, error],
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const [orderSearch, setOrderSearch] = useState<string | null>(null);

  // 주문 찾기를 떠나면 넘긴 주문번호를 지운다. 메뉴로 다시 열면 빈 칸에서 시작한다.
  useEffect(() => {
    if (pathname !== ORDER_SEARCH_PATH) setOrderSearch(null);
  }, [pathname]);

  const openOrderSearch = (orderNumber: string) => {
    setOrderSearch(orderNumber);
    router.push(ORDER_SEARCH_PATH);
  };

  return (
    <div className="min-h-dvh bg-frame text-foreground lg:pl-[216px]">
      <header className="sticky top-0 z-10 flex h-14 items-center justify-between gap-3 bg-card px-3.5 lg:hidden">
        <div className="flex items-center gap-1">
          <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
            <SheetTrigger
              aria-label="메뉴 열기"
              className="-ml-2.5 flex size-11 cursor-pointer items-center justify-center rounded-[14px] border-0 bg-transparent text-foreground outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
            >
              <Menu className="size-6" aria-hidden />
            </SheetTrigger>
            <SheetContent
              side="left"
              className="rounded-none bg-card data-[side=left]:max-w-[300px] [&_[data-slot=sheet-close]]:top-2 [&_[data-slot=sheet-close]]:right-2 [&_[data-slot=sheet-close]]:size-11"
            >
              <SheetHeader className="pl-7">
                <SheetTitle>
                  <Brand />
                </SheetTitle>
              </SheetHeader>
              <SheetBody className="flex flex-col px-3.5">
                <AdminNav groups={groups} counts={counts} onNavigate={() => setMenuOpen(false)} />
                {/* 좁은 화면에서는 위쪽 막대가 좁아 메뉴 시트 아래에 둔다(1024px 이상은 왼쪽 메뉴 아래). */}
                {showSellerLink && (
                  <div className="mt-4 flex flex-col border-0 border-t border-solid border-(--color-border) pt-4">
                    <SellerLink />
                  </div>
                )}
              </SheetBody>
            </SheetContent>
          </Sheet>
          <Brand />
        </div>
        <div className="flex items-center gap-1 text-sm">
          {/* 1024px 이상은 왼쪽 메뉴에 늘 보인다. 좁은 화면은 메뉴를 열지 않고 바로 간다. */}
          <Link
            href={ORDER_SEARCH_PATH}
            aria-label="주문 찾기"
            className="flex size-11 items-center justify-center rounded-[14px] text-foreground outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
          >
            <Search className="size-6" aria-hidden />
          </Link>
          <AdminLogoutButton className="whitespace-nowrap text-muted-foreground" />
        </div>
      </header>
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[216px] flex-col overflow-y-auto bg-card px-3.5 py-2 lg:flex">
        <div className="mb-1 flex min-h-11 items-center px-3.5">
          <Brand />
        </div>
        <AdminNav groups={groups} counts={counts} />
        <div className="mt-auto flex flex-col pt-2">
          {showSellerLink && <SellerLink />}
          <AdminLogoutButton
            icon
            className="flex w-full items-center gap-3 rounded-[14px] px-3.5 text-left text-muted-foreground hover:bg-(--color-surface-muted)"
          />
        </div>
      </aside>
      <main
        className={`mx-auto w-full max-w-[1320px] px-3.5 pt-4 pb-10 lg:px-7 lg:pt-6 ${ADMIN_CONTROLS}`}
      >
        <AdminWorkContext.Provider
          value={{ queue, loading, error, reload, counts, orderSearch, openOrderSearch }}
        >
          {children}
        </AdminWorkContext.Provider>
      </main>
    </div>
  );
}
