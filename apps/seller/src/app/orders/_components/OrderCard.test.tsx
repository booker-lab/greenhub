import { readFileSync } from 'node:fs';
import type { Order } from '@greenhub/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { OrderSummaryCard } from '../[id]/_components/OrderInfoSection';
import { OrderCard } from './OrderCard';
import { OrdersTable } from './OrdersTable';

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
  renderToStaticMarkup(<OrderSummaryCard order={{ ...order, ...overrides }} groupConfig={null} />);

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

  it('PC 표도 카드와 같은 표시와 버튼을 쓴다', () => {
    const table = (cancellationProgress: Order['cancellationProgress']) =>
      renderToStaticMarkup(
        <OrdersTable
          caption="주문"
          groups={[{ key: 'all', label: '', rows: [{ ...order, cancellationProgress }] }]}
        />,
      );
    expect(table(undefined)).toContain('준비 시작');
    expect(table('in_progress')).toContain('취소 처리 중');
    expect(table('in_progress')).not.toContain('준비 시작');
    expect(table('stopped')).toContain('취소가 멈췄어요');
    expect(table('stopped')).toContain('해결하기');
    expect(card({ cancellationProgress: 'stopped' })).toContain('해결하기');
  });

  it('멈춘 취소는 안내 상자 안에서 다시 시도하고, 처리 중에는 누를 수 없다', () => {
    const box = (disabled: boolean) =>
      renderToStaticMarkup(
        <OrderSummaryCard
          order={{ ...order, cancellationProgress: 'stopped' }}
          groupConfig={null}
          cancelRetry={{ onClick: () => {}, disabled }}
        />,
      );
    expect(box(false)).toMatch(
      /다시 시도해도 끝나지 않으면[\s\S]*<button[^>]*>[\s\S]*취소 다시 시도/,
    );
    expect(box(false)).not.toMatch(/<button[^>]* disabled=""/);
    expect(box(true)).toMatch(/<button[^>]* disabled=""/);
    expect(info({ cancellationProgress: 'stopped' })).not.toContain('취소 다시 시도');
  });

  it('주문 상세는 멈춘 취소의 버튼을 상자에만 두고, 확인 창은 다른 취소와 같다', () => {
    const page = readFileSync(new URL('../[id]/page.tsx', import.meta.url), 'utf8');
    expect(page).toMatch(/cancelRetry=\{\s*cancelStopped/);
    expect(page).toContain('const showCancelBelow = canCancel && !cancelStopped;');
    expect(page.match(/onClick[=:] ?\{?openCancel\b/g)).toHaveLength(2);
    expect(page).not.toContain('취소 다시 시도');
  });

  it('이미 배송한 주문의 환불에는 포장 안내를 하지 않는다', () => {
    const detail = info({ status: 'DELIVERED', cancellationProgress: 'stopped' });
    expect(detail).toContain('취소가 멈췄어요');
    expect(detail).not.toContain('포장하지 마세요');
  });
});
