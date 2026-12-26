import { afterEach, expect, it, vi } from 'vitest';
import { pushInPlace } from './in-place-navigation';

// 이 시험은 '@/' 별칭을 풀지 않는다. 여기서는 알림을 쓰지 않는다.
vi.mock('@/components/app-toaster', () => ({ TOAST_WARNING: 'warning' }));

afterEach(() => vi.unstubAllGlobals());

it('주소 기록을 더할 때마다 새 상태를 넘긴다(Next가 받은 상태에 내부 표시를 써 넣고, 표시가 있으면 화면을 바꾸지 않는다)', () => {
  const received: unknown[] = [];
  const pushState = (state: Record<string, unknown>) => {
    received.push({ ...state });
    state.__NA = true;
  };
  vi.stubGlobal('window', { history: { pushState } });

  pushInPlace('/board#order=o-1');
  pushInPlace('/board#order=o-1&photo=1');

  expect(received).toEqual([{ greenhubInPlace: true }, { greenhubInPlace: true }]);
});
