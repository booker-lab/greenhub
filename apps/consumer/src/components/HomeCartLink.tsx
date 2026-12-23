'use client';

import { ShoppingBag } from 'lucide-react';
import Link from 'next/link';
import type { CSSProperties } from 'react';
import { cartBadgeLabel, useVisibleCartCount } from '@/hooks/useVisibleCartCount';

/** 홈 머리의 장바구니 링크. 담은 수 배지는 하단 메뉴가 없는 PC 홈에서만 보인다(휴대폰은 하단 메뉴가 보인다). */
export default function HomeCartLink({ style }: { style: CSSProperties }) {
  const visibleItemCount = useVisibleCartCount();
  return (
    <Link href="/cart" style={{ ...style, position: 'relative' }}>
      <ShoppingBag size={24} strokeWidth={1.9} aria-hidden />
      <span className="sr-only">장바구니</span>
      {visibleItemCount > 0 && (
        <span
          className="hidden home-wide:flex"
          style={{
            alignItems: 'center',
            background: 'var(--color-primary)',
            borderRadius: 'var(--radius-full)',
            color: 'var(--primary-foreground)',
            fontSize: 13,
            fontVariantNumeric: 'tabular-nums',
            fontWeight: 'var(--fw-bold)',
            height: 20,
            justifyContent: 'center',
            lineHeight: 1,
            minWidth: 20,
            padding: '0 5px',
            position: 'absolute',
            right: 0,
            top: 2,
          }}
        >
          {cartBadgeLabel(visibleItemCount)}
        </span>
      )}
    </Link>
  );
}
