import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const react = vi.hoisted(() => ({ useSyncExternalStore: vi.fn() }));
vi.mock('react', () => react);

import { useNightNoticeRefresh as refreshWhileOpen } from './useNightNoticeRefresh';

/** React처럼 구독하고, 알림을 받았을 때 값이 달라졌으면 그 시각을 적는다. */
function open(opened: boolean) {
  refreshWhileOpen(opened);
  const [subscribe, read] = react.useSyncExternalStore.mock.lastCall as [
    (listener: () => void) => () => void,
    () => boolean,
  ];
  let shown = read();
  const redrawnAt: string[] = [];
  const close = subscribe(() => {
    if (read() === shown) return;
    shown = read();
    redrawnAt.push(new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(11, 19));
  });
  return { redrawnAt, close };
}

describe('배송 시작 확인 창의 밤 안내', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['06:59:00', '07:00:00'],
    ['20:59:00', '21:00:00'],
  ])('%s에 연 창은 %s에 다시 그리고, 닫으면 멈춘다', (openedAt, changedAt) => {
    vi.useFakeTimers({ now: Date.parse(`2027-01-15T${openedAt}+09:00`) });
    const dialog = open(true);
    vi.advanceTimersByTime(2 * 60_000);
    expect(dialog.redrawnAt).toEqual([changedAt]);
    dialog.close();
    expect(vi.getTimerCount()).toBe(0);
    open(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('한 곳 시작·재개 창과 한 번에 시작하는 창이 열려 있을 때만 쓴다', () => {
    const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
    expect(source('../app/board/[orderId]/order-detail.tsx')).toContain(
      'useNightNoticeRefresh(confirmKind !== null);',
    );
    expect(source('../app/board/_client.tsx')).toContain(
      'useNightNoticeRefresh(batchConfirmOpen);',
    );
  });
});
