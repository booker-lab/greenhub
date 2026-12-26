import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHookHarness } from '../../../../testing/hook-harness';

const mocks = vi.hoisted(() => ({
  react: {} as Record<string, unknown>,
  apiJson: vi.fn(),
  visibleRefresh: vi.fn(),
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
vi.mock('@/hooks/useVisibleRefresh', () => ({ useVisibleRefresh: mocks.visibleRefresh }));

const { useOrderOperations } = await import('./useOrderOperations');

const issue = (over: Record<string, unknown> = {}) => ({
  id: 'issue-1',
  storeId: 'store-1',
  orderId: 'order-1',
  paymentId: null,
  type: 'CUSTOMER_NOTICE_FAILED',
  title: '고객 안내 최종 실패',
  severity: 'warning',
  status: 'OPEN',
  createdAt: '2027-01-20T00:00:00.000Z',
  updatedAt: '2027-01-20T00:00:00.000Z',
  resolvedAt: null,
  resolution: null,
  latestSnapshot: {},
  actions: [],
  ...over,
});
const onActionSettled = vi.fn();
const draw = () =>
  harness.render(() => useOrderOperations('store-1', 'order-1', onActionSettled));

/** 목록을 한 번 받은 화면. 그 뒤 요청의 답은 시험이 정한다. */
async function open(listed: unknown[]) {
  mocks.apiJson.mockResolvedValueOnce({ items: listed, hasMore: false });
  draw();
  await vi.waitFor(() => expect(draw().loading).toBe(false));
  return draw();
}

describe('운영 기록 조치', () => {
  beforeEach(() => {
    harness.reset();
    vi.clearAllMocks();
    mocks.apiJson.mockReset();
  });

  it('문자를 보내지 않고 그대로 돌아온 기록이면 보내지 않았다고 알린다', async () => {
    const screen = await open([issue()]);
    mocks.apiJson.mockResolvedValue(issue());
    await screen.executeAction(screen.issues[0]);
    expect(draw().error).toBe('문자를 보내지 않았어요. 전화로 알려 주세요.');
  });

  it('서버가 거절하면 그 까닭을 그대로 보인다', async () => {
    const screen = await open([issue()]);
    mocks.apiJson
      .mockResolvedValueOnce(issue())
      .mockRejectedValueOnce(new Error('이미 끝난 주문이라 보내지 않았어요.'))
      .mockResolvedValueOnce(issue());
    await screen.executeAction(screen.issues[0]);
    expect(draw().error).toBe('이미 끝난 주문이라 보내지 않았어요.');
  });

  it('문자를 보냈으면 알릴 것이 없고, 조치가 끝나면 주문을 다시 읽게 한다', async () => {
    const screen = await open([issue()]);
    mocks.apiJson
      .mockResolvedValueOnce(issue())
      .mockResolvedValueOnce(issue({ status: 'RESOLVED', resolvedAt: '2027-01-20T00:01:00.000Z' }));
    await screen.executeAction(screen.issues[0]);
    expect(draw().error).toBeNull();
    expect(draw().issues[0].status).toBe('RESOLVED');
    expect(onActionSettled).toHaveBeenCalledTimes(1);
  });

  it('조치가 실패해도 주문을 다시 읽게 한다', async () => {
    const screen = await open([issue({ type: 'AUTO_REFUND_FAILED' })]);
    mocks.apiJson.mockRejectedValue(new Error('환불 처리가 아직 끝나지 않았습니다.'));
    await screen.executeAction(screen.issues[0]);
    expect(onActionSettled).toHaveBeenCalledTimes(1);
  });
});

describe('운영 기록 조용히 다시 읽기', () => {
  beforeEach(() => {
    harness.reset();
    vi.clearAllMocks();
    mocks.apiJson.mockReset();
  });

  it('화면에 돌아오면 새 기록을 보이고, 불러오는 중 표시와 조치 오류는 건드리지 않는다', async () => {
    const screen = await open([issue()]);
    mocks.apiJson.mockResolvedValue(issue());
    await screen.executeAction(screen.issues[0]);

    mocks.apiJson.mockResolvedValue({ items: [issue(), issue({ id: 'issue-2' })], hasMore: false });
    const refresh = mocks.visibleRefresh.mock.lastCall?.[0] as () => Promise<void>;
    const reading = refresh();
    expect(draw().loading).toBe(false);
    await reading;
    expect(draw().issues).toHaveLength(2);
    expect(draw().error).toBe('문자를 보내지 않았어요. 전화로 알려 주세요.');
  });

  it('읽지 못하면 이전 기록을 그대로 둔다', async () => {
    const screen = await open([issue()]);
    mocks.apiJson.mockRejectedValue(new Error('연결 실패'));
    await screen.refreshQuietly();
    expect(draw().issues).toHaveLength(1);
    expect(draw().error).toBeNull();
  });

  it('처음 읽는 중에 끼어든 조용한 읽기가 실패해도 처음 읽은 기록을 보인다', async () => {
    let answer: (value: unknown) => void = () => {};
    mocks.apiJson.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    expect(draw().hasLoaded).toBe(false);
    mocks.apiJson.mockRejectedValueOnce(new Error('연결 실패'));
    await draw().refreshQuietly();
    // 아직 한 번도 읽지 못했으므로 없다고 할 수 없다.
    expect(draw().hasLoaded).toBe(false);
    answer({ items: [issue()], hasMore: false });
    await vi.waitFor(() => expect(draw().loading).toBe(false));
    expect(draw().issues).toHaveLength(1);
    expect(draw().hasLoaded).toBe(true);
  });

  it('늦게 온 앞선 읽기는 결과도 실패도 새로 읽은 기록을 덮지 않는다', async () => {
    let fail: (error: Error) => void = () => {};
    mocks.apiJson.mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject;
      }),
    );
    draw();
    mocks.apiJson.mockResolvedValueOnce({ items: [issue()], hasMore: false });
    await draw().refreshQuietly();
    fail(new Error('연결 실패'));
    await vi.waitFor(() => expect(draw().loading).toBe(false));
    expect(draw().issues).toHaveLength(1);
    expect(draw().error).toBeNull();
  });

  it('읽지 못했으면 읽은 적이 없다고 알린다', async () => {
    mocks.apiJson.mockRejectedValue(new Error('연결 실패'));
    draw();
    await vi.waitFor(() => expect(draw().loading).toBe(false));
    expect(draw().error).toBe('연결 실패');
    expect(draw().hasLoaded).toBe(false);
  });

  it('조치 중에 읽은 옛 기록이 조치 결과를 덮지 않는다', async () => {
    const screen = await open([issue()]);
    let answer: (value: unknown) => void = () => {};
    mocks.apiJson.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const reading = screen.refreshQuietly();
    mocks.apiJson
      .mockResolvedValueOnce(issue())
      .mockResolvedValueOnce(issue({ status: 'RESOLVED', resolvedAt: '2027-01-20T00:01:00.000Z' }));
    await screen.executeAction(screen.issues[0]);
    answer({ items: [issue()], hasMore: false });
    await reading;
    expect(draw().issues[0].status).toBe('RESOLVED');
  });
});

// 페이지는 여러 훅과 화면을 함께 써서 직접 그리지 않고 배선만 고정한다.
it('주문 상세는 조치가 끝나면 주문을, 주문 명령이 끝나면 기록을 다시 읽는다', () => {
  const page = readFileSync(new URL('../page.tsx', import.meta.url), 'utf8');
  expect(page).toContain('useOrderOperations(storeId, orderId, refresh)');
  expect(page).toContain('orderId, reload, handleReconciled, refreshOperations)');
  expect(page).toMatch(/const reloadAll = [^}]*refreshOperations\(\);\s+return reload\(\);/);
  expect(page).toMatch(/const handleSectionDone = [^}]*handleReconciled\(\);\s+void refreshOperations\(\);/);
  expect(page).not.toMatch(/reloadOrder=\{reload\}/);
});

it('운영 기록은 한 번이라도 읽었을 때만 없다고 한다', () => {
  const page = readFileSync(new URL('../page.tsx', import.meta.url), 'utf8');
  const section = readFileSync(
    new URL('../_components/OrderOperationsSection.tsx', import.meta.url),
    'utf8',
  );
  expect(page).toContain('hasLoaded={operationsLoaded}');
  expect(section).toMatch(/\{hasLoaded &&\s+!loading &&\s+!error &&\s+issues\.length === 0/);
});
