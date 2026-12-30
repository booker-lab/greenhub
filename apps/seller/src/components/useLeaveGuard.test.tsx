import { describe, expect, it } from 'vitest';
import { inAppLinkTarget } from './useLeaveGuard';

const HERE = 'https://seller.test/products/p1/detail-page';

function click(href: string | null, extra: Record<string, unknown> = {}, target = '') {
  const anchor = href === null ? null : { href: new URL(href, HERE).toString(), target };
  return {
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    target: { closest: () => anchor } as unknown as EventTarget,
    ...extra,
  };
}

describe('저장하지 않고 나가는 링크 가리기', () => {
  it('앱 안의 다른 화면으로 가는 링크를 잡는다', () => {
    expect(inAppLinkTarget(click('/products/p1/edit?a=1#b'), HERE)).toBe('/products/p1/edit?a=1#b');
  });

  it('새 탭, 바깥 사이트, 같은 화면, 링크가 아닌 곳은 그대로 둔다', () => {
    expect(inAppLinkTarget(click('/orders', { ctrlKey: true }), HERE)).toBeNull();
    expect(inAppLinkTarget(click('/orders', { button: 1 }), HERE)).toBeNull();
    expect(inAppLinkTarget(click('/orders', {}, '_blank'), HERE)).toBeNull();
    expect(inAppLinkTarget(click('https://other.test/'), HERE)).toBeNull();
    expect(inAppLinkTarget(click('#top'), HERE)).toBeNull();
    expect(inAppLinkTarget(click(null), HERE)).toBeNull();
  });
});
