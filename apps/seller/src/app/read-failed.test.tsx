import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHookHarness } from '../testing/hook-harness';

const mocks = vi.hoisted(() => ({
  react: {} as Record<string, unknown>,
  session: {
    user: { id: 'seller-1', storeId: 'store-1' as string | null, accessToken: 'token-1' },
  },
  apiJson: vi.fn(),
  packing: {} as Record<string, unknown>,
  issues: {} as Record<string, unknown>,
  orders: {} as Record<string, unknown>,
}));
const harness = createHookHarness();
Object.assign(mocks.react, harness.react);
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...mocks.react,
}));
vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: mocks.session, update: async () => null }),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('notFound');
  },
  useParams: () => ({ id: 'hub-1' }),
  useRouter: () => ({ push: () => {}, back: () => {} }),
}));
vi.mock('@/app/providers', () => ({ useFirebaseReady: () => true }));
vi.mock('@/lib/features', () => ({ isFeatureOn: () => true }));
vi.mock('@/lib/api', () => ({ apiJson: mocks.apiJson, ApiError: class extends Error {} }));
vi.mock('@/hooks/useRoundPacking', () => ({ useRoundPacking: () => mocks.packing }));
vi.mock('@/hooks/useStoreOperationIssues', () => ({
  useStoreOperationIssues: () => mocks.issues,
}));
vi.mock('@/hooks/useOrders', () => ({
  ACTIVE_SELLER_ORDERS_QUERY: {},
  SELLER_ORDERS_POLL_INTERVAL_MS: 60_000,
  useOrders: () => mocks.orders,
}));
vi.mock('@/hooks/useStoreProducts', () => ({
  useStoreProducts: () => ({ products: [], loading: false, error: null, hasLoaded: true }),
}));
vi.mock('@/hooks/useSaleRounds', () => ({
  useSaleRounds: () => ({ rounds: [], loading: false, error: null, refetch: () => {} }),
}));
vi.mock('./products/_components/ProductForm', () => ({ default: () => null }));
vi.mock('@/lib/logout', () => ({ logout: async () => {} }));
vi.mock('@/lib/onboarding-session', () => import('../lib/onboarding-session'));
vi.mock('@/lib/use-store-draft', () => import('../lib/use-store-draft'));
vi.mock('@/lib/use-token-ref', () => import('../lib/use-token-ref'));
vi.mock('@/hooks/useResettableTimeout', () => import('../hooks/useResettableTimeout'));
vi.mock('@/components/AppToaster', () => ({ notify: () => {} }));
vi.mock('@/components/PageHeader', () => ({ PageHeader: () => null }));
vi.mock('@/components/PageShell', () => ({ PageShell: () => null }));
vi.mock('@/components/PillTabs', () => ({ PillTabs: () => null }));
vi.mock('@/components/WorkCard', () => ({ WorkCard: () => null }));
vi.mock('@/components/form-parts', () => import('../components/form-parts'));
vi.mock('@/lib/admin-landing', () => ({ SELLER_HOME_PATH: '/' }));
vi.mock('@/components/StateViews', () => import('../components/StateViews'));

type Props = {
  children?: ReactNode;
  tabs?: unknown;
  text?: string;
  retryLabel?: string;
  onRetry?: () => void;
  onChange?: (value: unknown) => void;
  onClick?: () => unknown;
  onSubmit?: (event: { preventDefault: () => void }) => unknown;
  label?: unknown;
  title?: unknown;
  'aria-label'?: string;
  onValueChange?: (value: string) => void;
  id?: string;
  name?: string;
  type?: string;
  value?: unknown;
};

function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as ReactElement<Props>;
  // 배송비 카드는 화면 파일 안의 작은 부품이라 안의 입력 칸까지 펼친다.
  const inner =
    typeof element.type === 'function' && element.type.name === 'FeeCard'
      ? (element.type as (props: Props) => ReactNode)(element.props)
      : element.props.children;
  return [element, ...elements(inner)];
}

const PAGES = [
  {
    name: '가게 소개',
    load: () => import('./settings/store-profile/page'),
    failed: '가게 소개를 불러오지 못했어요',
    save: '저장',
    body: { intro: '저장된 소개', guarantee: { enabled: true, title: '보장', terms: ['약속'] } },
  },
  {
    name: '정산 계좌',
    load: () => import('./settings/payout-account/page'),
    failed: '저장된 계좌를 불러오지 못했어요',
    save: '저장',
    body: { account: null },
  },
  {
    name: '배송비',
    load: () => import('./settings/delivery/page'),
    failed: '배송비 설정을 불러오지 못했어요',
    save: '저장',
    body: { directFee: 5000 },
  },
  {
    name: '배송 슬롯',
    load: () => import('./settings/daily-caps/page'),
    failed: '배송 슬롯을 불러오지 못했어요',
    // 날짜 칸을 눌러야 저장 칸이 열린다.
    save: 15,
    body: { caps: [] },
  },
  {
    name: '거점 수정',
    load: () => import('./hubs/[id]/edit/page'),
    failed: '거점 정보를 불러오지 못했어요',
    save: '변경 저장',
    body: { name: '이천 거점', address: '이천시', addressDetail: '2층' },
  },
  {
    name: '사업자 프로필 수정',
    load: () => import('./onboarding/page'),
    failed: '사업자 정보를 불러오지 못했어요',
    save: '저장',
    body: { name: '디어 오키드' },
  },
] as const;

function openPage(page: () => unknown) {
  const draw = async () => {
    harness.render(page);
    await new Promise((resolve) => setTimeout(resolve));
    harness.render(page);
    return elements(harness.render(page) as ReactNode);
  };
  return { draw };
}
const has = (tree: ReactElement<Props>[], label: string | number) =>
  tree.some((element) => element.props.children === label || element.props.title === label);
const byProps = (tree: ReactElement<Props>[], match: (props: Props) => boolean) => {
  const found = tree.find((element) => match(element.props));
  if (!found) throw new Error('찾는 칸이 화면에 없어요');
  return found.props;
};
const press = (tree: ReactElement<Props>[], label: string | number) =>
  byProps(tree, (props) => props.children === label && Boolean(props.onClick)).onClick?.();
const type = (props: Props, value: string) =>
  props.onChange?.({ currentTarget: { value }, target: { name: props.name, value } });
/** 저장 요청(조회가 아닌 요청)의 주소와 본문. */
const writes = () =>
  mocks.apiJson.mock.calls
    .filter(([, , options]) => options?.method)
    .map(([path, , options]) => ({
      path,
      method: options.method,
      body: JSON.parse(options.body),
    }));
const failure = (tree: ReactElement<Props>[], text: string) =>
  tree.find((element) => element.props.text === text);

beforeEach(() => {
  harness.reset();
  mocks.apiJson.mockReset();
  mocks.session = { user: { id: 'seller-1', storeId: 'store-1', accessToken: 'token-1' } };
});

describe('저장된 값을 읽지 못한 설정 화면', () => {
  it.each(PAGES)(
    '$name: 양식 대신 안내를 보이고, 다시 읽은 뒤에만 저장할 수 있다',
    async (page) => {
      const { default: Page } = await page.load();
      mocks.apiJson.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      const view = openPage(Page);

      const failed = await view.draw();
      expect(has(failed, page.save)).toBe(false);
      const notice = failure(failed, page.failed);
      expect(notice?.props.retryLabel).toBe('다시 불러오기');
      expect(mocks.apiJson).toHaveBeenCalledTimes(1);

      mocks.apiJson.mockResolvedValue(page.body);
      notice?.props.onRetry?.();
      const loaded = await view.draw();
      expect(failure(loaded, page.failed)).toBeUndefined();
      expect(has(loaded, page.save)).toBe(true);
      expect(mocks.apiJson).toHaveBeenCalledTimes(2);
    },
  );
});

// 가게별로 다른 값을 돌려주는 조회와, 저장 요청의 본문을 볼 화면들.
const ACCOUNT = {
  bankName: '국민은행',
  accountHolder: '첫 가게',
  accountNumberMasked: '****1234',
  accountNumberLast4: '1234',
};
const DELIVERY_FEES = {
  directFee: 5000,
  hubFee: 1500,
  parcelFee: 4500,
  freeThresholdDirect: 60000,
  freeThresholdHub: 35000,
  freeThresholdParcel: 55000,
  weatherRestrictionActive: true,
};
const STORE_PAGES = [
  {
    name: '가게 소개',
    load: () => import('./settings/store-profile/page'),
    first: { intro: '첫 가게 소개' },
    second: { intro: '둘째 가게 소개' },
    field: (props: Props) => props.label === '한 줄 소개',
    values: ['첫 가게 소개', '둘째 가게 소개'],
  },
  {
    name: '정산 계좌',
    load: () => import('./settings/payout-account/page'),
    first: { account: ACCOUNT },
    // 둘째 가게는 아직 등록한 계좌가 없다.
    second: { account: null },
    field: (props: Props) => props.id === 'payout-holder',
    values: ['첫 가게', ''],
  },
  {
    name: '배송비',
    load: () => import('./settings/delivery/page'),
    first: { directFee: 5000 },
    second: { directFee: 7000 },
    field: (props: Props) => props.type === 'number',
    values: [5000, 7000],
  },
  {
    name: '사업자 프로필 수정',
    load: () => import('./onboarding/page'),
    first: { name: '첫 가게' },
    second: { name: '둘째 가게' },
    field: (props: Props) => props.name === 'name',
    values: ['첫 가게', '둘째 가게'],
  },
] as const;

describe('읽은 값은 그 가게에만 쓴다', () => {
  const switchStore = (storeId: string, accessToken = 'token-1') => {
    mocks.session = { user: { id: 'seller-1', storeId, accessToken } };
  };

  it.each(STORE_PAGES)(
    '$name: 토큰만 바뀌면 입력을 두고, 가게가 바뀌면 비우고 다시 읽는다',
    async (page) => {
      const { default: Page } = await page.load();
      mocks.apiJson.mockResolvedValueOnce(page.first);
      const view = openPage(Page);
      const loaded = await view.draw();
      expect(byProps(loaded, page.field).value).toBe(page.values[0]);

      type(byProps(loaded, page.field), '9');
      switchStore('store-1', 'token-2');
      expect(String(byProps(await view.draw(), page.field).value)).toBe('9');
      expect(mocks.apiJson).toHaveBeenCalledTimes(1);

      let answer: (body: unknown) => void = () => {};
      mocks.apiJson.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      switchStore('store-2');
      expect((await view.draw()).some((element) => page.field(element.props))).toBe(false);
      expect(mocks.apiJson.mock.lastCall?.[0]).toMatch(/^\/stores\/store-2/);

      answer(page.second);
      expect(byProps(await view.draw(), page.field).value).toBe(page.values[1]);
    },
  );

  it.each(STORE_PAGES)('$name: 늦게 온 앞 가게의 응답은 버린다', async (page) => {
    const { default: Page } = await page.load();
    let late: (body: unknown) => void = () => {};
    mocks.apiJson.mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
    const view = openPage(Page);
    await view.draw();

    mocks.apiJson.mockResolvedValueOnce(page.second);
    switchStore('store-2');
    await view.draw();
    late(page.first);
    expect(byProps(await view.draw(), page.field).value).toBe(page.values[1]);
  });

  it('정산 계좌: 저장하는 사이 가게가 바뀌면 앞 가게의 계좌를 보이지 않는다', async () => {
    const { default: Page } = await import('./settings/payout-account/page');
    mocks.apiJson.mockResolvedValueOnce({ account: ACCOUNT });
    const view = openPage(Page);
    type(
      byProps(await view.draw(), (props) => props.id === 'payout-number'),
      '123-456-7890',
    );
    let saved: (body: unknown) => void = () => {};
    mocks.apiJson.mockReturnValueOnce(new Promise((resolve) => (saved = resolve)));
    press(await view.draw(), '저장');

    mocks.apiJson.mockResolvedValueOnce({ account: null });
    switchStore('store-2');
    await view.draw();
    saved({ account: ACCOUNT });
    const tree = await view.draw();
    expect(has(tree, '계좌 등록')).toBe(true);
    expect(byProps(tree, (props) => props.id === 'payout-holder').value).toBe('');
  });
});

describe('저장 요청', () => {
  it('배송비: 조회 응답의 다른 칸은 빼고 서버가 받는 칸만 보낸다', async () => {
    const { default: Page } = await import('./settings/delivery/page');
    mocks.apiJson.mockResolvedValueOnce({
      storeId: 'store-1',
      ...DELIVERY_FEES,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z',
    });
    const view = openPage(Page);
    type(
      byProps(await view.draw(), (props) => props.type === 'number'),
      '6000',
    );
    mocks.apiJson.mockResolvedValueOnce({});
    press(await view.draw(), '저장');
    expect(writes()).toEqual([
      {
        path: '/stores/store-1/delivery-config',
        method: 'PATCH',
        body: { ...DELIVERY_FEES, directFee: 6000 },
      },
    ]);
  });

  it('가게 소개: 고친 칸과 함께 저장돼 있던 값을 그대로 보낸다', async () => {
    const { default: Page } = await import('./settings/store-profile/page');
    mocks.apiJson.mockResolvedValueOnce({
      id: 'store-1',
      intro: '저장된 소개',
      story: '고르는 기준',
      region: '경기 이천',
      sinceYear: 2010,
      guarantee: { enabled: true, title: '보장', terms: ['약속'] },
      showDemandSignals: true,
    });
    const view = openPage(Page);
    type(
      byProps(await view.draw(), (props) => props.label === '한 줄 소개'),
      '새 소개',
    );
    mocks.apiJson.mockResolvedValueOnce({});
    press(await view.draw(), '저장');
    expect(writes()).toEqual([
      {
        path: '/stores/store-1',
        method: 'PATCH',
        body: {
          intro: '새 소개',
          story: '고르는 기준',
          region: '경기 이천',
          sinceYear: 2010,
          guarantee: { enabled: true, title: '보장', terms: ['약속'] },
          showDemandSignals: true,
        },
      },
    ]);
  });

  it('정산 계좌: 등록한 계좌가 없어도 처음 등록할 수 있다', async () => {
    const { default: Page } = await import('./settings/payout-account/page');
    mocks.apiJson.mockResolvedValueOnce({ account: null });
    const view = openPage(Page);
    const tree = await view.draw();
    expect(has(tree, '계좌 등록')).toBe(true);
    byProps(tree, (props) => props.id === 'payout-bank').onValueChange?.('국민은행');
    type(
      byProps(tree, (props) => props.id === 'payout-holder'),
      '첫 가게',
    );
    type(
      byProps(tree, (props) => props.id === 'payout-number'),
      '123-456-7890',
    );
    mocks.apiJson.mockResolvedValueOnce({ account: ACCOUNT });
    press(await view.draw(), '저장');
    expect(writes()).toEqual([
      {
        path: '/stores/store-1/payout-account',
        method: 'PUT',
        body: { bankName: '국민은행', accountHolder: '첫 가게', accountNumber: '123-456-7890' },
      },
    ]);
    expect(has(await view.draw(), '계좌 바꾸기')).toBe(true);
    expect(mocks.apiJson).toHaveBeenCalledTimes(2);
  });

  it('정산 계좌: 저장 응답을 읽지 못하면 없음으로 보이지 않고 저장된 계좌를 다시 읽는다', async () => {
    const { default: Page } = await import('./settings/payout-account/page');
    mocks.apiJson.mockResolvedValueOnce({ account: ACCOUNT });
    const view = openPage(Page);
    type(
      byProps(await view.draw(), (props) => props.id === 'payout-number'),
      '123-456-7890',
    );
    const tree = await view.draw();
    mocks.apiJson.mockResolvedValueOnce({}).mockResolvedValueOnce({ account: ACCOUNT });
    press(tree, '저장');
    const saved = await view.draw();
    expect(has(saved, '계좌 등록')).toBe(false);
    expect(has(await view.draw(), '계좌 바꾸기')).toBe(true);
    expect(mocks.apiJson.mock.lastCall?.[2]).toBeUndefined();
    expect(mocks.apiJson).toHaveBeenCalledTimes(3);
  });

  it('사업자 정보: 가게가 없으면 아무것도 읽지 않고 바로 등록할 수 있다', async () => {
    const { default: Page } = await import('./onboarding/page');
    mocks.session = { user: { id: 'seller-1', storeId: null, accessToken: 'token-1' } };
    const view = openPage(Page);
    const tree = await view.draw();
    expect(mocks.apiJson).not.toHaveBeenCalled();
    type(
      byProps(tree, (props) => props.name === 'name'),
      '새 가게',
    );
    type(
      byProps(tree, (props) => props.name === 'phone'),
      '01012345678',
    );
    mocks.apiJson.mockRejectedValueOnce(new Error('시험은 등록 요청까지만 본다'));
    byProps(await view.draw(), (props) => Boolean(props.onSubmit)).onSubmit?.({
      preventDefault: () => {},
    });
    expect(writes()).toEqual([
      {
        path: '/stores',
        method: 'POST',
        body: { name: '새 가게', ceoName: '', phone: '010-1234-5678', address: '' },
      },
    ]);
  });

  it('배송 슬롯: 달을 바꾸면 고치던 날짜를 닫아 저장할 수 없다', async () => {
    const { default: Page } = await import('./settings/daily-caps/page');
    mocks.apiJson.mockResolvedValue({ caps: [] });
    const view = openPage(Page);
    // 지난 날짜는 누를 수 없으므로 다음 달에서 고른다.
    const nextMonth = (tree: ReactElement<Props>[]) =>
      byProps(tree, (props) => props['aria-label'] === '다음 달').onClick?.();
    nextMonth(await view.draw());
    const day = (await view.draw()).find(
      (element) =>
        element.type === 'button' &&
        elements(element.props.children).some((child) => child.props.children === 15),
    );
    day?.props.onClick?.();
    const editing = await view.draw();
    expect(has(editing, '저장')).toBe(true);

    nextMonth(editing);
    expect(has(await view.draw(), '저장')).toBe(false);
    expect(writes()).toEqual([]);
  });
});

describe('고객 반응', () => {
  it.each([
    ['reviews', '후기를 불러오지 못했어요', '아직 후기가 없어요'],
    ['restock', '알림 신청을 불러오지 못했어요', '알림 신청이 아직 없어요'],
    ['requests', '찾는 상품 제안을 불러오지 못했어요', '찾는 상품 제안이 아직 없어요'],
  ])('%s: 읽지 못한 것을 없음으로 보이지 않는다', async (tab, failedText, emptyText) => {
    const { default: Page } = await import('./reactions/page');
    mocks.apiJson.mockResolvedValue([]);
    const view = openPage(Page);
    const first = await view.draw();
    if (tab !== 'reviews') {
      mocks.apiJson.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      first.find((element) => element.props.tabs)?.props.onChange?.(tab);
    } else {
      harness.reset();
      mocks.apiJson.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    }

    const failed = await view.draw();
    expect(failure(failed, emptyText)).toBeUndefined();
    const notice = failure(failed, failedText);
    expect(notice?.props.retryLabel).toBe('다시 불러오기');

    notice?.props.onRetry?.();
    const loaded = await view.draw();
    expect(failure(loaded, failedText)).toBeUndefined();
    expect(failure(loaded, emptyText)).toBeDefined();
  });
});

// 빈 목록 안내(EmptyState)를 쓰는 화면. 읽지 못한 것은 "없음"이 아니라 모르는 것이다.
describe('읽기 실패일 때는 없다고 말하지 않는다', () => {
  const offline = new TypeError('Failed to fetch');

  it('거점 관리: 목록 대신 실패를 알리고 다시 읽는다', async () => {
    const { default: Page } = await import('./hubs/page');
    mocks.apiJson.mockRejectedValueOnce(offline).mockResolvedValueOnce({ hubs: [] });
    const view = openPage(Page);
    const failed = await view.draw();
    expect(failure(failed, '등록된 거점이 없습니다')).toBeUndefined();

    failure(failed, '거점 목록을 불러오지 못했어요')?.props.onRetry?.();
    const loaded = await view.draw();
    expect(failure(loaded, '거점 목록을 불러오지 못했어요')).toBeUndefined();
    expect(failure(loaded, '등록된 거점이 없습니다')).toBeDefined();
  });

  it('상품 수정: 서버가 없다고 답했을 때만 찾을 수 없다고 한다', async () => {
    const { default: Page } = await import('./products/[id]/edit/page');
    const { ApiError } = await import('@/lib/api');
    const failedText = '상품을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.';
    mocks.apiJson.mockRejectedValueOnce(offline);
    const view = openPage(Page);
    const failed = await view.draw();
    expect(failure(failed, '상품을 찾을 수 없습니다')).toBeUndefined();

    mocks.apiJson.mockRejectedValueOnce(Object.assign(new ApiError(404, '없음'), { status: 404 }));
    failure(failed, failedText)?.props.onRetry?.();
    const missing = await view.draw();
    expect(failure(missing, failedText)).toBeUndefined();
    expect(failure(missing, '상품을 찾을 수 없습니다')).toBeDefined();
  });

  it('운영 확인: 다시 읽지 못했으면 확인할 기록이 없다고 하지 않는다', async () => {
    const { default: Page } = await import('./operations/page');
    const read = { issues: [], openIssues: [], unreadableCount: 0, loading: false, role: 'seller' };
    const text = '확인할 운영 기록이 없어요';
    const counts = (tree: ReactElement<Props>[]) =>
      (byProps(tree, (props) => Boolean(props.tabs)).tabs as Array<{ count?: number }>).map(
        (tab) => tab.count,
      );

    mocks.issues = { ...read, error: '연결 실패', hasLoaded: true };
    expect(failure(await openPage(Page).draw(), text)).toBeUndefined();
    mocks.issues = { ...read, error: '연결 실패', hasLoaded: false };
    const unread = await openPage(Page).draw();
    expect(failure(unread, text)).toBeUndefined();
    expect(counts(unread)).toEqual([undefined, undefined]);
    mocks.issues = { ...read, error: null, hasLoaded: true };
    expect(failure(await openPage(Page).draw(), text)).toBeDefined();
  });

  it('포장 목록: 다시 읽지 못했고 이전 목록이 비었으면 목록 대신 실패를 알린다', async () => {
    const { RoundPackingGate } = await import('./packing/[roundId]/_components/RoundPackingGate');
    const children = vi.fn(() => null);
    const drawGate = () => {
      const gate = RoundPackingGate({ roundId: 'round-1', title: '', backHref: '/', children });
      return (gate.type as (props: unknown) => unknown)(gate.props);
    };
    const round = { id: 'round-1', status: 'CLOSED', cancellation: null };
    const read = { data: { round, rows: [] }, notFound: false, refreshing: false };

    mocks.packing = { ...read, error: '연결 실패' };
    const failed = await openPage(drawGate).draw();
    expect(children).not.toHaveBeenCalled();
    expect(failure(failed, '주문을 불러오지 못했어요. 연결 실패')).toBeDefined();
    mocks.packing = { ...read, error: null };
    await openPage(drawGate).draw();
    expect(children).toHaveBeenCalled();
  });

  it('준비 물량: 다시 읽지 못했고 이전 물량이 없으면 없다고 하지 않는다', async () => {
    const { default: Page } = await import('./prep/page');
    const text = '오늘 준비할 물량이 없습니다';
    const read = { orders: [], loading: false, hasLoaded: true, refresh: () => {} };
    mocks.orders = { ...read, error: '연결 실패' };
    const failed = await openPage(Page).draw();
    expect(failure(failed, text)).toBeUndefined();
    expect(failure(failed, '준비할 주문을 불러오지 못했어요')).toBeDefined();
    mocks.orders = { ...read, error: null };
    expect(failure(await openPage(Page).draw(), text)).toBeDefined();
  });
});
