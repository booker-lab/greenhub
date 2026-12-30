import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SELLER_ORDERS_POLL_INTERVAL_MS } from '../hooks/useOrders.freshness';
import { startVisiblePolling } from './visible-polling';

describe('보이는 동안 다시 읽기', () => {
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const win = new EventTarget();

  beforeEach(() => {
    vi.useFakeTimers();
    page.visibilityState = 'visible';
    vi.stubGlobal('document', page);
    vi.stubGlobal('window', win);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('주문과 같은 간격과 화면 복귀에 다시 읽고, 멈추면 더 읽지 않는다', () => {
    const reload = vi.fn();
    const stop = startVisiblePolling(reload, () => false, SELLER_ORDERS_POLL_INTERVAL_MS);
    vi.advanceTimersByTime(SELLER_ORDERS_POLL_INTERVAL_MS * 2);
    expect(reload).toHaveBeenCalledTimes(2);
    win.dispatchEvent(new Event('focus'));
    page.dispatchEvent(new Event('visibilitychange'));
    expect(reload).toHaveBeenCalledTimes(4);

    stop();
    vi.advanceTimersByTime(SELLER_ORDERS_POLL_INTERVAL_MS * 2);
    win.dispatchEvent(new Event('focus'));
    expect(reload).toHaveBeenCalledTimes(4);
  });

  it('숨은 탭이거나 읽는 중이면 건너뛴다', () => {
    const reload = vi.fn();
    let inFlight = true;
    const stop = startVisiblePolling(reload, () => inFlight, SELLER_ORDERS_POLL_INTERVAL_MS);
    vi.advanceTimersByTime(SELLER_ORDERS_POLL_INTERVAL_MS);
    inFlight = false;
    page.visibilityState = 'hidden';
    vi.advanceTimersByTime(SELLER_ORDERS_POLL_INTERVAL_MS);
    expect(reload).not.toHaveBeenCalled();
    stop();
  });
});
