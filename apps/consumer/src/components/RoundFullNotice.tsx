'use client';

import type { ReactNode } from 'react';
import { Button } from '@/components/Button';
import {
  ROUND_FULL_DETAIL,
  ROUND_FULL_KEPT_NOTICE,
  ROUND_FULL_TITLE,
} from '@/lib/round-schedule-label';

// 자리가 모두 찬 회차의 장바구니·결제 안내. 저절로 바뀌는 것과 별개로 바로 확인할 버튼을 둔다.
export default function RoundFullNotice({
  onRetry,
  checking,
  error,
  inCart = true,
  className = '',
  children,
}: {
  onRetry: () => void;
  /** 다시 확인하는 중. */
  checking: boolean;
  /** 다시 확인하지 못한 까닭. */
  error: string | null;
  /** 사려던 상품이 장바구니에 있을 때만 담은 상품이 남아 있다고 말한다. */
  inCart?: boolean;
  className?: string;
  /** "다시 확인" 옆에 둘 다른 길. */
  children?: ReactNode;
}) {
  return (
    <div
      className={`p-4 ${className}`}
      role="status"
      data-testid="round-full-notice"
      style={{ background: 'var(--color-apricot)', borderRadius: 'var(--radius)' }}
    >
      <p className="m-0" style={{ fontWeight: 'var(--fw-bold)' }}>
        {ROUND_FULL_TITLE}
      </p>
      <p className="m-0 mt-1 text-sm">
        {inCart && `${ROUND_FULL_KEPT_NOTICE} `}
        {ROUND_FULL_DETAIL}
      </p>
      {error && !checking && (
        <p className="m-0 mt-1 text-sm" style={{ color: 'var(--color-danger)' }}>
          {error}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" className="flex-auto" disabled={checking} onClick={onRetry}>
          {checking ? '다시 확인하는 중' : '다시 확인'}
        </Button>
        {children}
      </div>
    </div>
  );
}
