import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppLink, pushInPlace, replaceInPlace, useAppRouter } from './in-place-navigation';

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn() },
  add: vi.fn(),
}));

// 이 시험은 '@/' 별칭을 풀지 않는다.
vi.mock('@/components/app-toaster', () => ({ TOAST_WARNING: 'warning' }));
vi.mock('@greenhub/ui/components/toast', () => ({ toast: { add: mocks.add } }));
vi.mock('next/navigation', () => ({ useRouter: () => mocks.router }));
vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useMemo: <T>(create: () => T) => create(),
}));

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());

// 고정 id라 여러 번 눌러도 알림 하나만 갱신된다.
const OFFLINE_TOAST = {
  id: 'offline-navigation',
  type: 'warning',
  description: '신호가 없어 열지 못했어요. 신호가 잡히면 다시 눌러 주세요.',
};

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

it('앱 안에서 바꾸는 주소는 신호와 상관없이 주소 기록만 바꾼다', () => {
  const replaceState = vi.fn();
  vi.stubGlobal('window', { history: { replaceState } });
  vi.stubGlobal('navigator', { onLine: false });
  replaceInPlace('/board?tab=preparing');
  expect(replaceState).toHaveBeenCalledWith(null, '', '/board?tab=preparing');
  expect(mocks.router.replace).not.toHaveBeenCalled();
  expect(mocks.add).not.toHaveBeenCalled();
});

it('신호가 없으면 서버 화면으로 이동하지 않고 알린다', () => {
  vi.stubGlobal('navigator', { onLine: false });
  const router = useAppRouter();
  expect(router.push('/map')).toBe(false);
  expect(router.replace('/board')).toBe(false);
  expect(mocks.router.push).not.toHaveBeenCalled();
  expect(mocks.router.replace).not.toHaveBeenCalled();
  expect(mocks.add.mock.calls).toEqual([[OFFLINE_TOAST], [OFFLINE_TOAST]]);
  // 뒤로 가기는 이미 본 화면이라 막지 않는다.
  router.back();
  expect(mocks.router.back).toHaveBeenCalledTimes(1);
});

it('신호가 있으면 그대로 이동한다', () => {
  vi.stubGlobal('navigator', { onLine: true });
  const router = useAppRouter();
  expect(router.push('/map')).toBe(true);
  expect(router.replace('/board')).toBe(true);
  expect(mocks.router.push).toHaveBeenCalledWith('/map');
  expect(mocks.router.replace).toHaveBeenCalledWith('/board');
  expect(mocks.add).not.toHaveBeenCalled();
});

it('링크는 신호가 없으면 열지 않고 알리며, 앱 안에서 이미 연 누름은 건드리지 않는다', () => {
  const click = (onLine: boolean, onClick?: (event: { preventDefault(): void }) => void) => {
    vi.stubGlobal('navigator', { onLine });
    const event = {
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
    };
    const link = AppLink({ href: '/map', children: '지도', onClick } as never) as unknown as {
      props: { onClick(event: unknown): void };
    };
    link.props.onClick(event);
    return event.defaultPrevented;
  };
  expect(click(true)).toBe(false);
  expect(click(false)).toBe(true);
  expect(mocks.add.mock.calls).toEqual([[OFFLINE_TOAST]]);
  expect(click(false, (event) => event.preventDefault())).toBe(true);
  expect(mocks.add).toHaveBeenCalledTimes(1);
});
