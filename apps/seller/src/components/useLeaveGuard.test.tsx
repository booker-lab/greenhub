import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHookHarness } from '../testing/hook-harness';

const mocks = vi.hoisted(() => ({ react: {} as Record<string, unknown> }));
const harness = createHookHarness();
Object.assign(mocks.react, harness.react);
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...mocks.react,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const { inAppLinkTarget, useLeaveGuard } = await import('./useLeaveGuard');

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

describe('나가기 확인 창', () => {
  const draw = (unsaved = true) => {
    const guard = harness.render(() => useLeaveGuard(unsaved));
    const dialog = guard.dialog as ReactElement<{
      opened: boolean;
      onConfirm: () => void;
      onClose: () => void;
    }>;
    return { ...guard, ...dialog.props };
  };
  beforeEach(() => {
    harness.reset();
    const target = { addEventListener: () => {}, removeEventListener: () => {} };
    vi.stubGlobal('window', target);
    vi.stubGlobal('document', target);
  });

  it('쓰던 글이 없으면 바로 하고, 있으면 나가기를 눌러야 한다', () => {
    const action = vi.fn();
    draw(false).leave(action);
    expect(action).toHaveBeenCalledOnce();
    draw().leave(action);
    expect(action).toHaveBeenCalledOnce();
    expect(draw()).toMatchObject({ opened: true, asking: true });
    draw().onConfirm();
    expect(action).toHaveBeenCalledTimes(2);
    expect(draw()).toMatchObject({ opened: false, asking: false });
  });

  it('이미 답한 창의 버튼이 늦게 눌려도 하지 않는다', () => {
    const first = vi.fn();
    const second = vi.fn();
    draw().leave(first);
    const old = draw();
    old.onClose();
    old.onConfirm();
    draw().leave(second);
    draw();
    old.onConfirm();
    old.onClose();
    expect(draw().opened).toBe(true);
    const { onConfirm } = draw();
    onConfirm();
    onConfirm();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });
});
