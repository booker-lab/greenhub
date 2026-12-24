'use client';

import { useSession } from 'next-auth/react';
import { useCart } from '@/hooks/useCart';
import { isFeatureOn } from '@/lib/features';

/** 메뉴의 장바구니 배지에 쓸 수량(하단 메뉴와 PC 홈 머리가 함께 쓴다). 보이지 않아야 하면 0. */
export function useVisibleCartCount(): number {
  const { status: sessionStatus } = useSession();
  const { itemCount } = useCart();
  // 비회원 장바구니(guest-cart, 벤치마킹 비교 기능)가 켜지면 로그인 전에도 담은 수를 보여준다.
  const visibleItemCount =
    sessionStatus === 'authenticated' || (isFeatureOn('guest-cart') && sessionStatus !== 'loading')
      ? itemCount
      : 0;
  return visibleItemCount;
}

/** 배지 글자. 두 자리를 넘으면 "99+". */
export function cartBadgeLabel(visibleItemCount: number): string {
  return visibleItemCount > 99 ? '99+' : String(visibleItemCount);
}
