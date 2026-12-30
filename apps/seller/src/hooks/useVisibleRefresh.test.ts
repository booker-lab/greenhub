import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// DOM 없이 훅의 effect만 돌린다. 한 번 그린 화면을 켜 둔 상태를 흉내 낸다.
let cleanup: (() => void) | undefined;
vi.mock('react', () => ({
  useRef: (current: unknown) => ({ current }),
  useEffect: (effect: () => () => void) => {
    cleanup = effect();
  },
}));

const { useVisibleRefresh } = await import('./useVisibleRefresh');

const MINUTE = 60_000;
const page = { visibilityState: 'visible' };
const listeners = new Map<string, () => void>();
const target = {
  addEventListener: (name: string, listener: () => void) => listeners.set(name, listener),
  removeEventListener: (name: string) => listeners.delete(name),
};

describe('켜 둔 화면 다시 읽기', () => {
  beforeEach(() => {
    page.visibilityState = 'visible';
    listeners.clear();
    vi.useFakeTimers();
    vi.stubGlobal('document', Object.assign(page, target));
    vi.stubGlobal('window', target);
  });
  afterEach(() => {
    cleanup?.();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('보이는 동안 1분마다, 화면에 돌아오면 바로 한 번 읽는다', async () => {
    const refresh = vi.fn(async () => {});
    useVisibleRefresh(refresh);
    expect(refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(MINUTE * 2);
    expect(refresh).toHaveBeenCalledTimes(2);

    page.visibilityState = 'hidden';
    await vi.advanceTimersByTimeAsync(MINUTE * 5);
    expect(refresh).toHaveBeenCalledTimes(2);

    page.visibilityState = 'visible';
    listeners.get('visibilitychange')?.();
    listeners.get('focus')?.();
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it('앞선 읽기가 끝나기 전에는 겹쳐 읽지 않고, 화면이 닫히면 멈춘다', async () => {
    let finish = () => {};
    const refresh = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    useVisibleRefresh(refresh);
    await vi.advanceTimersByTimeAsync(MINUTE * 3);
    expect(refresh).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(refresh).toHaveBeenCalledTimes(2);

    finish();
    cleanup?.();
    await vi.advanceTimersByTimeAsync(MINUTE * 3);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(listeners.size).toBe(0);
  });
});
