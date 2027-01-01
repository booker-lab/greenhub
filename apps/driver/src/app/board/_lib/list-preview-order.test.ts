import { describe, expect, it } from 'vitest';
import { toListPreviewOrder } from './list-preview-order';

const row = {
  id: 'order-1',
  status: 'DELIVERING',
  deliveryMethod: 'direct',
  assignedToMe: true,
  deliveryDate: '2027-01-25T15:00:00.000Z',
  storeId: 'store-1',
  address: '증포동 103동 1204호',
};

describe('toListPreviewOrder', () => {
  it('내가 배송 중인 회차 직배송 주문은 목록 값 그대로 미리 보인다', () => {
    expect(toListPreviewOrder(row)).toEqual({ ...row, listPreview: true });
  });

  it('배송 중이 아니거나, 내 주문·회차 직배송인지 모르면 만들지 않는다', () => {
    for (const change of [
      { status: 'PREPARING' },
      { status: 'DELIVERY_HELD' },
      { deliveryMethod: 'hub' },
      { assignedToMe: undefined },
      { deliveryDate: null },
      { storeId: undefined },
    ]) {
      expect(toListPreviewOrder({ ...row, ...change })).toBeNull();
    }
    expect(toListPreviewOrder(null)).toBeNull();
  });
});
