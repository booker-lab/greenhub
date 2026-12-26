import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHookHarness } from '../testing/hook-harness';

const mocks = vi.hoisted(() => ({
  react: {} as Record<string, unknown>,
  session: { user: { id: 'seller-1', storeId: 'store-1', accessToken: 'token-1' } },
  apiJson: vi.fn(),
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
vi.mock('@/lib/logout', () => ({ logout: async () => {} }));
vi.mock('@/lib/onboarding-session', () => import('../lib/onboarding-session'));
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
  onChange?: (value: string) => void;
};

function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as ReactElement<Props>;
  return [element, ...elements(element.props.children)];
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
  tree.some((element) => element.props.children === label);
const failure = (tree: ReactElement<Props>[], text: string) =>
  tree.find((element) => element.props.text === text);

beforeEach(() => {
  harness.reset();
  mocks.apiJson.mockReset();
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
