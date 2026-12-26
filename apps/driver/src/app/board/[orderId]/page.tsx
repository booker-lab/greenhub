'use client';

import { readRouteParam } from '@greenhub/shared';
import { cn } from '@greenhub/ui/lib/utils';
import { use } from 'react';
import { text } from '@/components/look';
import { AppLink } from '../_lib/in-place-navigation';
import { OrderDetail } from './order-detail';

// 링크·새로고침으로 바로 연 주문 상세. 배송 목록에서 누르면 목록 화면이 같은 OrderDetail을 앱 안에서 그린다.
export default function OrderDetailPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId: rawOrderId } = use(params);
  // 경로 파라미터는 형식을 검사한 원래 ID로 읽는다. 맞지 않으면 주문 요청을 보내지 않는다.
  const orderId = readRouteParam(rawOrderId);
  if (!orderId) {
    return (
      <div
        style={{
          minHeight: '100dvh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div className="flex flex-col items-center gap-3 px-4">
          <p
            className={cn(text, 'text-center')}
            style={{ color: 'var(--driver-text-muted)', wordBreak: 'keep-all' }}
          >
            주문 주소가 올바르지 않아요. 배송 목록에서 주문을 다시 선택해 주세요.
          </p>
          <AppLink
            href="/board"
            replace
            className={cn(text, 'inline-flex min-h-11 items-center underline underline-offset-4')}
            style={{ color: 'var(--color-text)', fontWeight: 'var(--fw-bold)' }}
          >
            배송 목록으로
          </AppLink>
        </div>
      </div>
    );
  }
  return <OrderDetail orderId={orderId} />;
}
