import type { RedeliveryFeeActions } from '@greenhub/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RedeliveryFeeControls } from './RedeliveryFeeControls';

const all: RedeliveryFeeActions = {
  canChangeAmount: true,
  canWaive: true,
  canRequestPayment: true,
  requestsLeftToday: 3,
};
const render = (
  actions: RedeliveryFeeActions | undefined,
  options: { fee?: number | null; locked?: boolean } = {},
) =>
  renderToStaticMarkup(
    <RedeliveryFeeControls
      fee={options.fee === undefined ? 5000 : options.fee}
      actions={actions}
      busy={false}
      locked={options.locked ?? false}
      onCommand={async () => true}
    />,
  );
const buttons = (html: string) =>
  [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(([, attributes, text]) => [
    text.replace(/<[^>]*>/g, ''),
    / disabled=""/.test(attributes) ? '막힘' : '누를 수 있음',
  ]);

describe('RedeliveryFeeControls', () => {
  it('결제 전이면 세 버튼과 오늘 더 보낼 수 있는 횟수를 보인다', () => {
    const html = render(all);
    expect(buttons(html)).toEqual([
      ['금액 고치기', '누를 수 있음'],
      ['받지 않기', '누를 수 있음'],
      ['결제 다시 요청', '누를 수 있음'],
    ]);
    expect(html).toContain('오늘 3번 더 보낼 수 있어요');
  });

  it('오늘 요청을 모두 보냈으면 다시 요청만 막고 이유를 보인다', () => {
    const html = render({ ...all, canRequestPayment: false, requestsLeftToday: 0 });
    expect(buttons(html).map(([, state]) => state)).toEqual(['누를 수 있음', '누를 수 있음', '막힘']);
    expect(html).toContain('내일 다시 보낼 수 있어요');
  });

  it('재배송비를 낸 재배송이 다시 보류되면 받지 않기만 보인다', () => {
    const html = render({ ...all, canChangeAmount: false, canRequestPayment: false });
    expect(buttons(html)).toEqual([['받지 않기', '누를 수 있음']]);
    expect(html).not.toContain('보낼 수 있어요');
  });

  it('다른 처리 중이면 모두 막는다', () => {
    expect(buttons(render(all, { locked: true })).map(([, state]) => state)).toEqual([
      '막힘',
      '막힘',
      '막힘',
    ]);
  });

  it('이미 결제했거나, 받지 않는 보류거나, 예전 서버면 아무것도 보이지 않는다', () => {
    expect(render({ ...all, canChangeAmount: false, canWaive: false })).toBe('');
    expect(render(undefined, { fee: null })).toBe('');
    expect(render(undefined)).toBe('');
  });
});
