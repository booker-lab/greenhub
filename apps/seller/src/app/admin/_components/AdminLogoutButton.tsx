'use client';

import { LogOut } from 'lucide-react';
import { logout } from '@/lib/logout';

// 순수 관리자는 판매자 설정 화면(로그아웃 위치)에 갈 수 없으므로 어드민 틀에서 로그아웃한다.
export function AdminLogoutButton({
  icon = false,
  className = '',
}: {
  icon?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => void logout()}
      className={`min-h-11 cursor-pointer appearance-none border-0 bg-transparent text-sm font-bold outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${icon ? '' : 'p-0'} ${className}`}
    >
      {icon && <LogOut className="size-5 shrink-0" aria-hidden />}
      로그아웃
    </button>
  );
}
