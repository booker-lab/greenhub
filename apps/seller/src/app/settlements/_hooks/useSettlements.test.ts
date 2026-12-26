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
const draw = () => harness.render(() => useSettlements('daily'));

beforeEach(() => harness.reset());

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
