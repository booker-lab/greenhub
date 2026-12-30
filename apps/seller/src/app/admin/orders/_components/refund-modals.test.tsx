import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AdminOrder } from '@/hooks/useAdmin';

// 확인창은 Portal이라 정적으로 그릴 수 없어, 창에 넘긴 경고 문장만 본다.
vi.mock('../../_components/AdminConfirmDialog', () => ({
  AdminConfirmDialog: ({ warning }: { warning: string }) => warning,
}));

const { RefundConfirmModal } = await import('./RefundConfirmModal');
const { PostDeliveryRefundModal } = await import('./PostDeliveryRefundModal');

const order = (status: AdminOrder['status']) =>
  ({
    id: 'order-1',
    storeId: 'store-1',
    status,
    totalAmount: 39_000,
    deliveryMethod: 'direct',
    createdAt: '2027-01-20T00:00:00.000Z',
  }) as AdminOrder;
const noop = () => {};
const NOTICE = '결제된 재배송비가 있으면 함께 환불합니다.';

describe('환불 확인창의 재배송비 안내', () => {
  const refund = (status: AdminOrder['status']) =>
    renderToStaticMarkup(
      <RefundConfirmModal
        target={order(status)}
        reason=""
        onReasonChange={noop}
        onConfirm={noop}
        onClose={noop}
      />,
    );

  it('배송 전·배송 후 환불은 결제된 재배송비도 함께 환불한다고 알린다', () => {
    expect(refund('DELIVERY_HELD')).toContain(NOTICE);
    expect(
      renderToStaticMarkup(
        <PostDeliveryRefundModal
          target={order('DELIVERED')}
          reasonCode={null}
          onReasonCodeChange={noop}
          memo=""
          onMemoChange={noop}
          onConfirm={noop}
          onClose={noop}
        />,
      ),
    ).toContain(NOTICE);
  });

  it('결제 대기 주문의 취소에는 쓰지 않는다', () => {
    expect(refund('PENDING')).not.toContain('재배송비');
  });
});
