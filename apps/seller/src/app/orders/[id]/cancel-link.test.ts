import { describe, expect, it } from 'vitest';
import { buildOrderCancelHref, wantsCancel } from './cancel-link';

describe('주문 취소 창을 바로 여는 주소', () => {
  it('주문 상세로 가고 취소 창을 열라는 표시만 붙인다', () => {
    expect(buildOrderCancelHref('order/1')).toBe('/orders/order%2F1?cancel=1');
    expect(wantsCancel('?cancel=1')).toBe(true);
    for (const search of ['', '?cancel=0', '?tab=DONE']) expect(wantsCancel(search)).toBe(false);
  });
});
