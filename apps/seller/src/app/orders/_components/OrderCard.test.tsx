import type { Order } from '@greenhub/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { OrderInfoSection } from '../[id]/_components/OrderInfoSection';
import { OrderCard } from './OrderCard';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock('@/lib/features', () => ({ isFeatureOn: () => false }));

const order = {
  id: 'order-1',
  orderNumber: '20270117-000001',
  status: 'ACCEPTED',
  saleType: 'normal',
  deliveryMethod: 'direct',
  deliveryFee: 0,
  deliveryAddress: { address: '시험 주소', addressDetail: '', zipCode: '00000' },
  totalAmount: 30000,
  quantity: 1,
  productName: '호접란',
  createdAt: '2027-01-17T01:00:00.000Z',
  requestedDeliveryDate: '2027-01-26',
} as Order;

const card = (overrides: Partial<Order> = {}) =>
  renderToStaticMarkup(<OrderCard order={{ ...order, ...overrides }} />);
const info = (overrides: Partial<Order> = {}) =>
  renderToStaticMarkup(
    <OrderInfoSection order={{ ...order, ...overrides }} productName={null} groupConfig={null} />,
  );

describe('취소가 끝나지 않은 주문의 표시', () => {
  it('취소가 없으면 주문 상태와 준비 시작을 그대로 보인다', () => {
    expect(card()).toContain('결제 완료');
    expect(card()).toContain('준비 시작');
    expect(info()).toContain('결제 완료');
    expect(info()).not.toContain('포장하지 마세요');
  });

  it.each([
    ['in_progress', '취소 처리 중', '환불을 처리하고 있어요'],
    ['stopped', '취소가 멈췄어요', '관리자에게 알려 주세요'],
  ] as const)(
    '%s이면 상태 대신 "%s"를 보이고 준비 시작을 권하지 않는다',
    (progress, label, guide) => {
      const listed = card({ cancellationProgress: progress });
      expect(listed).toContain(label);
      expect(listed).not.toContain('결제 완료');
      expect(listed).not.toContain('준비 시작');

      const detail = info({ cancellationProgress: progress });
      expect(detail).toContain(label);
      expect(detail).not.toContain('결제 완료');
      expect(detail).toContain('준비하거나 포장하지 마세요');
      expect(detail).toContain(guide);
    },
  );

  it('이미 배송한 주문의 환불에는 포장 안내를 하지 않는다', () => {
    const detail = info({ status: 'DELIVERED', cancellationProgress: 'stopped' });
    expect(detail).toContain('취소가 멈췄어요');
    expect(detail).not.toContain('포장하지 마세요');
  });
});
