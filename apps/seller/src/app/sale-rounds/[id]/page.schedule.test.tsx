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
vi.mock('@/app/_components/TodayRoundCard', () => ({ TodayRoundCard: () => null }));
vi.mock('@/components/ConfirmModal', () => ({ ConfirmModal: () => null }));
vi.mock('@/components/PageHeader', () => ({ PageHeader: () => null }));
vi.mock('@/components/PageShell', () => ({ PageShell: () => null }));
vi.mock('@/components/RoundDeadlineStrip', () => ({ RoundDeadlineStrip: () => null }));
vi.mock('@/components/RoundLabelPrintLink', () => ({ RoundLabelPrintLink: () => null }));
vi.mock('@/components/RoundPackageLabelsButton', () => ({ RoundPackageLabelsButton: () => null }));
vi.mock('@/components/RoundTagTextsButton', () => ({ RoundTagTextsButton: () => null }));
vi.mock('@/components/RoundPurchaseListCard', () => ({ RoundPurchaseListCard: () => null }));
vi.mock('@/components/StateViews', () => ({
  EmptyState: () => null,
  ErrorState: () => null,
  LoadingState: () => null,
  ProblemBox: () => null,
}));
vi.mock('@/components/StatusChip', () => ({ StatusChip: () => null }));
vi.mock('@/components/TodoCard', () => ({ TodoButton: () => null, TodoCard: () => null }));
vi.mock('@/components/WorkCard', () => ({ WorkCard: () => null }));
vi.mock('@/components/form-parts', () => ({ FOOTER_SPACE: '', HINT: '', SUB_BUTTON: '' }));
vi.mock('@/hooks/useOrders', () => ({
  SELLER_ORDERS_POLL_INTERVAL_MS: 60_000,
  useOrders: () => ({}),
}));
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
vi.mock('@/lib/round-orders', () => import('../../../lib/round-orders'));
vi.mock('@/lib/today-stage', () => import('../../../lib/today-stage'));
vi.mock('@/lib/round-purchase-list', () => ({ isPurchaseListRound: () => false }));
vi.mock('../../../components/Button', () => ({ Button: () => null, ButtonLink: () => null }));
vi.mock('../RoundSalesModeNotice', () => ({ RoundSalesModeNotice: () => null }));
vi.mock('./RoundCancelModal', () => ({ RoundCancelModal: () => null }));
vi.mock('./RoundForm', () => ({ RoundForm: () => null }));
vi.mock('./RoundOrdersSection', () => ({ RoundOrdersSection: () => null }));
vi.mock('./SaveFirstNotice', () => ({ SaveFirstNotice: () => null }));

const { default: SaleRoundDetailPage } = await import('./page');
const { scheduledMessage } = await import('./page.logic');

type Props = Record<string, unknown> & { children?: ReactNode };
/** 할 일 카드의 버튼과 진행 상황의 안내·버튼은 children이 아닌 자리로 넘긴다. */
const slots = ({ children, action, messages, statusButton }: Props) =>
  [children, action, messages, statusButton] as ReactNode[];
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
  return match(element.props) ? element : find(slots(element.props), match);
}
function text(node: ReactNode): string {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(text).join('');
  if (!node || typeof node !== 'object' || !('props' in node)) return '';
  return slots((node as Element).props)
    .map(text)
    .join('');
}

const OPEN_AT = Date.parse('2027-01-17T01:00:00.000Z');
const round = {
  id: 'round-1',
  storeId: 'store-1',
  name: '1월 26일 배송 회차',
  status: 'DRAFT',
  cancellation: null,
  schedule: {
    orderOpenAt: '2027-01-17T01:00:00.000Z',
    orderCloseAt: '2027-01-24T15:00:00.000Z',
    auctionAt: '2027-01-24T22:00:00.000Z',
    deliveryStartAt: '2027-01-25T15:00:00.000Z',
    deliveryEndAt: '2027-01-26T00:00:00.000Z',
    timezone: 'Asia/Seoul',
  },
  counters: {},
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

/** 회차를 열고 예약 확인까지 누른다. 응답은 answeredAt에 온다. */
async function schedule(now: number, answeredAt = now) {
  vi.setSystemTime(now);
  mocks.getRound.mockResolvedValue(round);
  mocks.changeStatus.mockImplementation(async () => {
    vi.setSystemTime(answeredAt);
    return scheduled;
  });
  draw();
  await vi.waitFor(() => expect(shows('판매 예정으로 예약')).toBe(true));
  press('판매 예정으로 예약');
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

  it('예약하는 사이 주문이 열렸으면 열었다고 하고 판매 중인 회차를 보인다', async () => {
    mocks.refreshRound.mockResolvedValue({ ...scheduled, status: 'OPEN' });
    await schedule(OPEN_AT - 1_000, OPEN_AT + 1_000);
    expect(shows('회차 주문을 바로 열었습니다.')).toBe(true);
    expect(shows('판매 예정으로 예약했습니다')).toBe(false);
    expect(find(draw(), (props) => props.children === '주문 마감')).not.toBeNull();
  });

  it('열렸는지 읽지 못했으면 단정하지 않는다', async () => {
    mocks.refreshRound.mockRejectedValue(new Error('연결 실패'));
    await schedule(OPEN_AT - 1_000, OPEN_AT + 1_000);
    expect(shows('회차를 예약했습니다. 주문이 열렸는지는 확인하지 못했으니')).toBe(true);
    expect(shows('상태 변경 실패')).toBe(false);
  });

  it('다시 읽은 회차가 이미 마감됐으면 마감됐다고 한다', () => {
    expect(scheduledMessage('CLOSED')).toBe('주문 마감 시각이 지나 회차가 바로 마감됐습니다.');
  });

  it('누를 때 이미 지난 일정이면 보내지 않고 무엇이 지났는지 알린다', async () => {
    vi.setSystemTime(OPEN_AT + 60_000);
    mocks.getRound.mockResolvedValue(round);
    draw();
    await vi.waitFor(() => expect(shows('판매 예정으로 예약')).toBe(true));
    press('판매 예정으로 예약');
    expect(shows('이미 지났어요. 일정을 고쳐 저장한 뒤 예약해 주세요.')).toBe(true);
    expect(mocks.changeStatus).not.toHaveBeenCalled();
  });
});
