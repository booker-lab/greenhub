'use client';

import {
  Banknote,
  History,
  Image as ImageIcon,
  LayoutGrid,
  ListTodo,
  type LucideIcon,
  MessageSquareText,
  ReceiptText,
  Search,
  Star,
  Store,
  Truck,
  UserPlus,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ADMIN_TODO_PROBLEM,
  type AdminNavGroup,
  type AdminTodoCounts,
  formatAdminTodoCount,
  isAdminNavActive,
} from './navItems';

const ICONS: Record<string, LucideIcon> = {
  '/admin': ListTodo,
  '/admin/search': Search,
  '/admin/orders': ReceiptText,
  '/admin/settlements': Banknote,
  '/admin/drivers': Truck,
  '/admin/stores': Store,
  '/admin/users': Users,
  '/admin/invite': UserPlus,
  '/admin/partner-inquiries': MessageSquareText,
  '/admin/varieties': LayoutGrid,
  '/admin/banner': ImageIcon,
  '/admin/reviews': Star,
  '/admin/audit': History,
};

// 관리자 메뉴 — 할 일 순서로 묶고, 메뉴 오른쪽에는 처리할 일의 수만 쓴다(ui-redesign-plan.md §5.6).
// 현재 메뉴는 판매자 메뉴와 같은 초록 면이고 aria-current="page"로도 알린다.
// 메뉴 이동은 전체 새로고침 없이 한다(next/link, 링크 의미 유지). 목록(ul/li)을 쓰지 않는다 — 어드민 E2E가
// listitem 역할로 화면의 행을 찾는다(apps/e2e/tests/_helpers/admin-local.ts rowOrListItem).
export function AdminNav({
  groups,
  counts,
  onNavigate,
}: {
  groups: AdminNavGroup[];
  counts: AdminTodoCounts;
  /** 메뉴 시트(1024px 미만)에서 메뉴를 누르면 시트를 닫는다. */
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  return (
    <nav aria-label="관리자 메뉴" className="flex flex-col gap-1.5">
      {groups.map((group) => (
        <div key={group.label} className="flex flex-col">
          <p className="m-0 px-3.5 pb-1 text-xs font-bold text-muted-foreground">{group.label}</p>
          {group.items.map((item) => {
            const active = isAdminNavActive(pathname, item.href);
            const todo = item.todo ? formatAdminTodoCount(counts[item.todo]) : null;
            const Icon = ICONS[item.href];
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                onClick={onNavigate}
                className={`flex min-h-11 items-center gap-3 rounded-[14px] px-3.5 text-base font-bold no-underline outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
                  active
                    ? 'bg-(--nav-on) text-(--nav-on-text)'
                    : 'text-muted-foreground hover:bg-(--color-surface-muted)'
                }`}
              >
                {Icon && <Icon className="size-5 shrink-0" aria-hidden />}
                <span className="whitespace-nowrap">{item.label}</span>
                {todo && item.todo && (
                  <span
                    className={`ml-auto text-sm font-bold tabular-nums ${
                      ADMIN_TODO_PROBLEM[item.todo] ? 'text-(--color-danger)' : ''
                    }`}
                  >
                    <span className="sr-only">{', 처리할 일 '}</span>
                    {todo}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
