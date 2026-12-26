import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHookHarness } from '../testing/hook-harness';

const mocks = vi.hoisted(() => ({
  react: {} as Record<string, unknown>,
  apiJson: vi.fn(),
}));
const harness = createHookHarness();
Object.assign(mocks.react, harness.react);
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...mocks.react,
}));
vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { accessToken: 'token' } } }),
}));
vi.mock('@/lib/api', () => ({ apiJson: mocks.apiJson }));

const { useOrderArchive } = await import('./useOrderArchive');

const FIRST = '/stores/store-1/orders?scope=archive&limit=50';
const page = (ids: string[], nextCursor: string | null = null) => ({
  orders: ids.map((id) => ({ id })),
  hasMore: nextCursor !== null,
  nextCursor,
});
const paths = () => mocks.apiJson.mock.calls.map(([path]) => path);

/** 응답이 도착하고 effect가 더 할 일이 없을 때까지 다시 그린다. */
async function settle(enabled: boolean, loadAll: boolean) {
  const draw = () => harness.render(() => useOrderArchive('store-1', enabled, loadAll));
  draw();
  for (let i = 0; i < 10; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    draw();
  }
  return draw();
}

describe('끝난 주문 받기', () => {
  beforeEach(() => {
    harness.reset();
    mocks.apiJson.mockReset();
  });

  it('탭을 열면 첫 페이지만 받는다', async () => {
    mocks.apiJson.mockResolvedValueOnce(page(['a'], 'a'));
    const archive = await settle(true, false);
    expect(paths()).toEqual([FIRST]);
    expect(archive).toMatchObject({ loaded: true, hasMore: true });
  });

  it('찾는 동안에는 탭을 열지 않아도 끝까지 이어 받는다', async () => {
    mocks.apiJson
      .mockResolvedValueOnce(page(['a'], 'a'))
      .mockResolvedValueOnce(page(['b'], 'b'))
      .mockResolvedValueOnce(page(['c']));
    const archive = await settle(false, true);
    expect(paths()).toEqual([FIRST, `${FIRST}&cursor=a`, `${FIRST}&cursor=b`]);
    expect(archive.orders.map((order) => order.id)).toEqual(['a', 'b', 'c']);
    expect(archive).toMatchObject({ loaded: true, hasMore: false, loading: false, error: null });
  });

  it('받아 둔 뒤에 끝난 주문도 찾도록, 찾기를 시작하면 새로 받는다', async () => {
    mocks.apiJson.mockResolvedValueOnce(page(['a'])).mockResolvedValueOnce(page(['b', 'a']));
    await settle(true, false);
    const archive = await settle(false, true);
    expect(paths()).toEqual([FIRST, FIRST]);
    expect(archive.orders.map((order) => order.id)).toEqual(['b', 'a']);
  });

  it('이어 받다 실패하면 되풀이하지 않고 멈추고, 다시 시도하면 남은 것부터 끝까지 받는다', async () => {
    mocks.apiJson
      .mockResolvedValueOnce(page(['a'], 'a'))
      .mockRejectedValueOnce(new Error('서버 오류'))
      .mockResolvedValueOnce(page(['b']));
    const failed = await settle(false, true);
    expect(paths()).toHaveLength(2);
    expect(failed).toMatchObject({ hasMore: true, error: '서버 오류' });
    failed.retry();
    const archive = await settle(false, true);
    expect(archive.orders.map((order) => order.id)).toEqual(['a', 'b']);
    expect(archive).toMatchObject({ hasMore: false, error: null });
  });

  it('새로 받기에 실패한 뒤 다시 시도하면 옛 목록에 잇지 않고 처음부터 받는다', async () => {
    mocks.apiJson
      .mockResolvedValueOnce(page(['a'], 'a'))
      .mockRejectedValueOnce(new Error('서버 오류'))
      .mockResolvedValueOnce(page(['new', 'a']));
    await settle(true, false);
    const failed = await settle(false, true);
    failed.retry();
    const archive = await settle(false, true);
    expect(paths()).toEqual([FIRST, FIRST, FIRST]);
    expect(archive.orders.map((order) => order.id)).toEqual(['new', 'a']);
  });
});
