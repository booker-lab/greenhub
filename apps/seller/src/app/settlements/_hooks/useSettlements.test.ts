import { beforeEach, expect, it, vi } from 'vitest';
import { createHookHarness } from '../../../testing/hook-harness';

const mocks = vi.hoisted(() => ({ react: {} as Record<string, unknown>, apiJson: vi.fn() }));
const harness = createHookHarness();
Object.assign(mocks.react, harness.react);
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...mocks.react,
}));
vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { storeId: 'store-1', accessToken: 'token' } } }),
}));
vi.mock('@/lib/api', () => ({ ApiError: class extends Error {}, apiJson: mocks.apiJson }));

const { useSettlements } = await import('./useSettlements');
const draw = (tab: 'daily' | 'period' | 'orders' = 'daily') =>
  harness.render(() => useSettlements(tab));

beforeEach(() => {
  harness.reset();
  mocks.apiJson.mockReset();
});

it('날짜를 빨리 바꾸면 늦게 온 앞 날짜의 합계는 버린다', async () => {
  const answers = new Map<string, (value: unknown) => void>();
  mocks.apiJson.mockImplementation(
    (path: string) =>
      new Promise((resolve) => {
        answers.set(path.split('date=')[1], resolve);
      }),
  );
  draw().setSelectedDate('2027-01-25');
  draw();
  draw().setSelectedDate('2027-01-26');
  draw();

  answers.get('2027-01-26')?.({ count: 2 });
  await vi.waitFor(() => expect(draw().summary).toEqual({ count: 2 }));
  answers.get('2027-01-25')?.({ count: 9 });
  await Promise.resolve();
  await Promise.resolve();
  expect(draw().summary).toEqual({ count: 2 });
  expect(draw().summaryLoading).toBe(false);
});

const JANUARY = { from: '2027-01-01', to: '2027-01-26' };
const listed = (id: string) => ({ settlements: [{ id }], hasMore: true, nextCursor: 'next' });

it('다른 조건을 조회하면 새 결과가 올 때까지 앞 조건의 목록을 비운다', async () => {
  mocks.apiJson.mockResolvedValueOnce(listed('orders-tab'));
  draw('orders');
  await vi.waitFor(() => expect(draw('orders').settlements).toHaveLength(1));
  expect(draw('orders').listQuery).toEqual({});

  let answer: (value: unknown) => void = () => {};
  mocks.apiJson.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  void draw('period').fetchSettlements(JANUARY.from, JANUARY.to);
  expect(draw('period')).toMatchObject({
    settlements: [],
    hasMore: false,
    listLoading: true,
    listQuery: JANUARY,
  });
  answer(listed('january'));
  await vi.waitFor(() => expect(draw('period').listLoading).toBe(false));
  expect(draw('period').settlements).toEqual([{ id: 'january' }]);
});

it('다른 조건의 조회가 실패하면 앞 조건의 목록이 되살아나지 않는다', async () => {
  mocks.apiJson.mockResolvedValueOnce(listed('december'));
  await draw('period').fetchSettlements('2026-12-01', '2026-12-31');
  mocks.apiJson.mockRejectedValueOnce(new Error('연결 실패'));
  await draw('period').fetchSettlements(JANUARY.from, JANUARY.to);
  expect(draw('period')).toMatchObject({ settlements: [], hasMore: false, listQuery: JANUARY });
  expect(draw('period').listError).not.toBe('');
});

it('같은 조건을 다시 조회하는 동안에는 받은 목록을 둔다', async () => {
  mocks.apiJson.mockResolvedValueOnce(listed('january'));
  await draw('period').fetchSettlements(JANUARY.from, JANUARY.to);
  mocks.apiJson.mockReturnValueOnce(new Promise(() => {}));
  void draw('period').fetchSettlements(JANUARY.from, JANUARY.to);
  expect(draw('period').settlements).toEqual([{ id: 'january' }]);
});
