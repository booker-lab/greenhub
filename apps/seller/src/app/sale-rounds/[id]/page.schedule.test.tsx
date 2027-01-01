import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHookHarness } from '../../../testing/hook-harness';

const mocks = vi.hoisted(() => ({
  react: {} as Record<string, unknown>,
  getRound: vi.fn(),
  refreshRound: vi.fn(),
  changeStatus: vi.fn(),
}));
const harness = createHookHarness();
Object.assign(mocks.react, harness.react, { use: (value: unknown) => value });
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...mocks.react,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));
vi.mock('@/components/ConfirmModal', () => ({ ConfirmModal: () => null }));
vi.mock('@/components/PageHeader', () => ({ PageHeader: () => null }));
vi.mock('@/components/PageShell', () => ({ PageShell: () => null }));
vi.mock('@/components/RoundDeadlineStrip', () => ({ RoundDeadlineStrip: () => null }));
vi.mock('@/components/RoundPackageLabelsButton', () => ({ RoundPackageLabelsButton: () => null }));
vi.mock('@/components/RoundTagTextsButton', () => ({ RoundTagTextsButton: () => null }));
vi.mock('@/components/RoundPurchaseListCard', () => ({ RoundPurchaseListCard: () => null }));
vi.mock('@/components/StateViews', () => ({ EmptyState: () => null, LoadingState: () => null }));
vi.mock('@/hooks/useSaleRounds', () => ({
  useSaleRounds: () => ({
    pendingOperation: null,
    operationLoading: false,
    getRound: mocks.getRound,
    refreshRound: mocks.refreshRound,
    changeStatus: mocks.changeStatus,
    clearOperationError: () => {},
  }),
}));
vi.mock('@/hooks/useStoreProducts', () => ({ useStoreProducts: () => ({}) }));
vi.mock('@/hooks/useVisibleRefresh', () => ({ useVisibleRefresh: () => {} }));
vi.mock('@/lib/round-orders', () => ({ showsRoundOrders: () => false }));
vi.mock('@/lib/round-purchase-list', () => ({ isPurchaseListRound: () => false }));
vi.mock('../../../components/Button', () => ({ Button: () => null, ButtonLink: () => null }));
vi.mock('../RoundSalesModeNotice', () => ({ RoundSalesModeNotice: () => null }));
vi.mock('./RoundCancelModal', () => ({ RoundCancelModal: () => null }));
vi.mock('./RoundForm', () => ({ RoundForm: () => null }));
vi.mock('./RoundOrdersSection', () => ({ RoundOrdersSection: () => null }));
vi.mock('./SaveFirstNotice', () => ({ SaveFirstNotice: () => null }));

const { default: SaleRoundDetailPage } = await import('./page');

type Props = Record<string, unknown> & { children?: ReactNode };
type Element = ReactElement<Props>;
function find(node: ReactNode, match: (props: Props) => boolean): Element | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, match);
      if (found) return found;
    }
    return null;
  }
  if (!node || typeof node !== 'object' || !('props' in node)) return null;
  const element = node as Element;
  return match(element.props) ? element : find(element.props.children, match);
}
function text(node: ReactNode): string {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(text).join('');
  if (!node || typeof node !== 'object' || !('props' in node)) return '';
  return text((node as Element).props.children);
}

const OPEN_AT = Date.parse('2027-01-17T01:00:00.000Z');
const round = {
  id: 'round-1',
  storeId: 'store-1',
  name: '1월 26일 배송 회차',
  status: 'DRAFT',
  cancellation: null,
  schedule: { orderOpenAt: '2027-01-17T01:00:00.000Z', orderCloseAt: '2027-01-24T15:00:00.000Z' },
  deliveryRegion: { label: '경기도 이천시' },
  limits: { maxDeliveryAddresses: 15, maxItemQuantity: 30 },
  updatedAt: '2027-01-10T00:00:00.000Z',
  items: [],
};
// 상태를 바꾼 응답은 저장된 값(판매 예정)이다. 실제로 열렸는지는 다시 읽어야 안다.
const scheduled = { ...round, status: 'SCHEDULED', updatedAt: '2027-01-17T01:00:01.000Z' };

const page = harness.render(() => SaleRoundDetailPage({ params: { id: 'round-1' } as never }));
const detail = find(page, (props) => props.roundId === 'round-1') as Element;
const Detail = detail.type as (props: Props) => ReactNode;
const draw = () => harness.render(() => Detail(detail.props));
const shows = (value: string) => text(draw()).includes(value);

const press = (label: string) => {
  const button = find(draw(), (props) => props.children === label && 'onClick' in props) as Element;
  (button.props.onClick as () => void)();
};
const confirm = () => {
  const modal = find(
    draw(),
    (props) => props.opened === true && 'confirmLabel' in props,
  ) as Element;
  return (modal.props.onConfirm as () => Promise<void>)();
};

/** 회차를 열고 예약 확인까지 누른다. 주문 시작이 지났으면 한 번 더 묻는 창도 누른다. */
async function schedule(now: number) {
  vi.setSystemTime(now);
  mocks.getRound.mockResolvedValue(round);
  mocks.changeStatus.mockResolvedValue(scheduled);
  draw();
  await vi.waitFor(() => expect(shows('판매 예정으로 예약')).toBe(true));
  press('판매 예정으로 예약');
  await confirm();
  if (now < OPEN_AT) return;
  expect(mocks.changeStatus).not.toHaveBeenCalled();
  vi.setSystemTime(now + 1_000);
  await confirm();
}

describe('예약한 뒤의 안내', () => {
  beforeEach(() => {
    harness.reset();
    vi.resetAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => vi.useRealTimers());

  it('주문 시작 전이면 판매 예정으로 예약했다고 한다', async () => {
    await schedule(OPEN_AT - 60_000);
    expect(shows('회차를 판매 예정으로 예약했습니다.')).toBe(true);
    expect(mocks.refreshRound).not.toHaveBeenCalled();
  });

  it('바로 열렸으면 열었다고 하고 판매 중인 회차를 보인다', async () => {
    mocks.refreshRound.mockResolvedValue({ ...scheduled, status: 'OPEN' });
    await schedule(OPEN_AT + 60_000);
    expect(shows('회차 주문을 바로 열었습니다.')).toBe(true);
    expect(shows('판매 예정으로 예약했습니다')).toBe(false);
    expect(find(draw(), (props) => props.children === '주문 마감')).not.toBeNull();
  });

  it('주문 마감 시각까지 지난 회차면 바로 마감됐다고 한다', async () => {
    mocks.refreshRound.mockResolvedValue({
      ...scheduled,
      status: 'CLOSED',
      closeReason: 'SCHEDULE_ENDED',
    });
    await schedule(Date.parse(round.schedule.orderCloseAt) + 60_000);
    expect(shows('주문 마감 시각이 지나 회차가 바로 마감됐습니다.')).toBe(true);
  });

  it('열렸는지 읽지 못했으면 단정하지 않는다', async () => {
    mocks.refreshRound.mockRejectedValue(new Error('연결 실패'));
    await schedule(OPEN_AT + 60_000);
    expect(shows('회차를 예약했습니다. 주문이 열렸는지는 확인하지 못했으니')).toBe(true);
    expect(shows('상태 변경 실패')).toBe(false);
  });
});
