import type { Order } from '@greenhub/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ArrivalPhotoCard } from './ArrivalPhotoCard';

const render = (order: Partial<Order> & { deliveryPhotoRetentionEnded?: boolean }) =>
  renderToStaticMarkup(<ArrivalPhotoCard order={order} onReload={async () => {}} />);
const deliveredAt = '2027-01-25T21:12:00.000Z';

describe('도착 사진과 완료 시각', () => {
  it('사진과 한국 시각을 함께 보인다', () => {
    const html = render({ deliveredAt, deliveryPhotoUrl: 'https://signed.example.invalid/a' });
    expect(html).toContain('1월 26일 오전 6:12 완료');
    expect(html).toContain('src="https://signed.example.invalid/a"');
    expect(html).not.toContain('사진 다시 불러오기');
  });

  it('서버가 사진 주소를 만들지 못했으면 다시 불러오기를 보인다', () => {
    const html = render({ deliveredAt, deliveryPhotoUrl: null });
    expect(html).toContain('사진 다시 불러오기');
    expect(html).not.toContain('<img');
  });

  it('보관 기간이 지나 읽지 못하면 까닭을 적고 다시 불러오기를 두지 않는다', () => {
    const html = render({ deliveredAt, deliveryPhotoUrl: null, deliveryPhotoRetentionEnded: true });
    expect(html).toContain('보관 기간이 지나 사진이 없어요.');
    expect(html).not.toContain('사진 다시 불러오기');
  });

  it('보관 기간이 지났어도 남아 있는 사진은 보인다', () => {
    const html = render({
      deliveredAt,
      deliveryPhotoUrl: 'https://signed.example.invalid/a',
      deliveryPhotoRetentionEnded: true,
    });
    expect(html).toContain('<img');
    expect(html).not.toContain('보관 기간');
  });

  it('사진 없이 끝난 배송은 시각만 보인다', () => {
    const html = render({ deliveredAt });
    expect(html).toContain('완료');
    expect(html).not.toContain('사진');
  });

  it('배송이 끝나지 않았거나 두 칸을 싣지 않는 예전 API면 아무것도 그리지 않는다', () => {
    expect(render({})).toBe('');
  });
});
