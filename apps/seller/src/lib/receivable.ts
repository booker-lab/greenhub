import type {
  RoundPackingRow,
  SaleRound,
  SettlementPayoutState,
  SettlementStatus,
} from '@greenhub/shared';
import type { PayoutAccountStatus } from '../hooks/usePayoutAccountStatus.state';

// 판매자가 받을 돈(work-app-convenience-plan.md Q59). 정산 화면과 "오늘" 화면이 같은 기준을 쓴다.
// 금액은 서버가 만든 정산(배송 완료 주문마다 1건)의 판매자 지급액을 더하기만 하고, 수수료를 다시 계산하지 않는다.
// 보류 여부와 입금할 수 있는 첫날도 서버가 줄마다 알려 준 값만 쓴다(Q77, docs/specs/api/settlements.md §6).

export interface ReceivableSettlement {
  id: string;
  orderId: string;
  /** 2026-10 이후 생성된 회차 주문의 정산만 있다. */
  roundId?: string | null;
  status: SettlementStatus;
  totalAmount: number;
  platformFee: number;
  netAmount: number;
  /** 이 칸을 모르는 이전 서버의 응답에는 없다(undefined). 그때는 보류와 날짜를 알 수 없다. */
  payoutState?: SettlementPayoutState | null;
  payableDate?: string | null;
}

export interface MoneyCount {
  count: number;
  net: number;
}

export interface SettlementTotals {
  /** 받을 돈 = 확인 중 + 입금 준비됨. 지급 보류는 들어 있지 않다. */
  receivable: MoneyCount;
  pending: MoneyCount;
  confirmed: MoneyCount;
  paid: MoneyCount;
  held: MoneyCount;
  cancelled: MoneyCount;
  /** 받을 돈을 입금할 수 있는 날로 나눈 것. */
  payout: {
    /** 지금 입금할 수 있는 돈. */
    ready: MoneyCount;
    /** 첫날을 아는 돈과 그 날짜들(빠른 순, 겹치지 않음). */
    dated: MoneyCount;
    dates: string[];
    /** 서버가 첫날을 정하지 못한 돈. */
    undated: MoneyCount;
    /** 이전 서버가 상태를 알려 주지 않은 돈. */
    unknown: MoneyCount;
  };
  /** 지급 보류와 취소를 뺀 주문의 매출·수수료·정산액. */
  counted: { count: number; sales: number; fee: number; net: number };
}

const isUnpaid = (settlement: Pick<ReceivableSettlement, 'status'>) =>
  settlement.status === 'pending' || settlement.status === 'confirmed';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

/** 서버가 준 한국 날짜(YYYY-MM-DD)의 월·일·요일. 날짜가 아니면 null. */
function readDay(date: string | null | undefined) {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const day = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date) return null;
  return {
    text: `${day.getUTCMonth() + 1}월 ${day.getUTCDate()}일`,
    weekday: WEEKDAYS[day.getUTCDay()],
  };
}

export function summarizeSettlements(
  settlements: readonly ReceivableSettlement[],
): SettlementTotals {
  const zero = (): MoneyCount => ({ count: 0, net: 0 });
  const totals: SettlementTotals = {
    receivable: zero(),
    pending: zero(),
    confirmed: zero(),
    paid: zero(),
    held: zero(),
    cancelled: zero(),
    payout: { ready: zero(), dated: zero(), dates: [], undated: zero(), unknown: zero() },
    counted: { count: 0, sales: 0, fee: 0, net: 0 },
  };
  const { payout } = totals;
  const add = (to: MoneyCount, net: number) => {
    to.count += 1;
    to.net += net;
  };
  for (const settlement of settlements) {
    const { status, netAmount } = settlement;
    if (isUnpaid(settlement) && settlement.payoutState === 'held') {
      add(totals.held, netAmount);
      continue;
    }
    add(totals[status], netAmount);
    if (status === 'cancelled') continue;
    if (isUnpaid(settlement)) {
      add(totals.receivable, netAmount);
      if (settlement.payoutState === 'ready') add(payout.ready, netAmount);
      else if (settlement.payoutState !== 'scheduled') add(payout.unknown, netAmount);
      else if (settlement.payableDate && readDay(settlement.payableDate)) {
        add(payout.dated, netAmount);
        payout.dates.push(settlement.payableDate);
      } else add(payout.undated, netAmount);
    }
    totals.counted.count += 1;
    totals.counted.sales += settlement.totalAmount;
    totals.counted.fee += settlement.platformFee;
    totals.counted.net += netAmount;
  }
  payout.dates = [...new Set(payout.dates)].sort();
  return totals;
}

export interface PayoutLine {
  text: string;
  /** 여러 줄로 나뉠 때만 그 줄의 금액. 한 줄이면 큰 금액과 같으므로 null이다. */
  net: number | null;
}

/** 정산 계좌가 없으면 날이 되어도 이체할 수 없다. */
const NEEDS_ACCOUNT = '계좌를 등록하면 ';

/** 확정된 돈에 쓰는 말. 정산 계좌가 없으면 이체할 수 없으므로 "지금"이라고 하지 않는다. */
const READY_TEXT: Record<PayoutAccountStatus, { line: string; short: string }> = {
  registered: { line: '지금 입금할 수 있어요', short: '지금 가능' },
  missing: { line: `${NEEDS_ACCOUNT}입금할 수 있어요`, short: '계좌 등록 필요' },
  loading: { line: '정산 계좌를 확인하고 있어요', short: '계좌 확인 중' },
  error: { line: '정산 계좌를 확인하지 못했어요', short: '계좌 확인 못 함' },
};

/**
 * 받을 돈을 언제부터 입금할 수 있는지(Q77). 약속한 입금일이 아니라 운영자가 이체할 수 있게 되는 첫날이다.
 * 이전 서버라 상태를 모르는 돈이 있으면 아무 날도 말하지 않는다.
 */
export function payoutLines(
  { payout }: Pick<SettlementTotals, 'payout'>,
  account: PayoutAccountStatus,
): PayoutLine[] {
  if (payout.unknown.count > 0) return [];
  const lines: Array<{ text: string; net: number }> = [];
  if (payout.ready.count > 0) lines.push({ text: READY_TEXT[account].line, net: payout.ready.net });
  const first = readDay(payout.dates[0]);
  if (first) {
    lines.push({
      text: `${account === 'missing' ? NEEDS_ACCOUNT : ''}${first.text}(${first.weekday})부터 ${payout.dates.length > 1 ? '차례로 ' : ''}입금할 수 있어요`,
      net: payout.dated.net,
    });
  }
  if (payout.undated.count > 0) {
    lines.push({ text: '입금할 수 있는 날을 확인하고 있어요', net: payout.undated.net });
  }
  return lines.length > 1 ? lines : lines.map(({ text }) => ({ text, net: null }));
}

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 주문별 목록 한 줄의 입금 상태. 쓸 것이 없으면(취소, 이전 서버, 지급일을 모름) null. */
export function payoutText(
  {
    status,
    payoutState,
    payableDate,
    paidAt,
  }: Pick<ReceivableSettlement, 'status' | 'payoutState' | 'payableDate'> & {
    paidAt?: unknown;
  },
  account: PayoutAccountStatus,
): string | null {
  if (status === 'paid') {
    const paid = typeof paidAt === 'string' ? new Date(paidAt).getTime() : Number.NaN;
    if (Number.isNaN(paid)) return null;
    const day = readDay(new Date(paid + KST_OFFSET_MS).toISOString().slice(0, 10));
    return day && `${day.text} 지급`;
  }
  if (payoutState === 'held') return '지급 보류';
  if (payoutState === 'ready') return READY_TEXT[account].short;
  if (payoutState !== 'scheduled') return null;
  const day = readDay(payableDate);
  if (!day) return '날짜 확인 중';
  return `${account === 'missing' ? NEEDS_ACCOUNT : ''}${day.text}부터`;
}

const FINISHED: ReadonlySet<string> = new Set([
  'DELIVERED',
  'PICKED_UP',
  'REVIEWED',
  'CLOSED_UNDELIVERED',
  'CANCELLED',
]);

/** 배송이 끝나지 않아 아직 정산이 없는 주문 수. */
export const countUnfinishedOrders = (
  rows: readonly Pick<RoundPackingRow, 'status' | 'cancelling'>[],
) => rows.filter((row) => !row.cancelling && !FINISHED.has(row.status)).length;

export interface Receivable {
  /** 배송이 끝난 주문이 있는 가장 늦은 회차. 정산이 없으면 null. */
  round: { id: string; name: string } | null;
  /** 이번 회차. */
  current: SettlementTotals;
  /** 이번 회차가 아닌 모든 정산(회차를 모르는 옛 정산 포함). */
  earlier: SettlementTotals;
}

export function buildReceivable(
  rounds: ReadonlyArray<
    Pick<SaleRound, 'id' | 'name'> & { schedule: Pick<SaleRound['schedule'], 'deliveryStartAt'> }
  >,
  settlements: readonly ReceivableSettlement[],
): Receivable {
  const settled = new Set(settlements.map((settlement) => settlement.roundId));
  const round = rounds
    .filter((item) => settled.has(item.id))
    .reduce<(typeof rounds)[number] | null>(
      (latest, item) =>
        !latest ||
        Date.parse(item.schedule.deliveryStartAt) > Date.parse(latest.schedule.deliveryStartAt)
          ? item
          : latest,
      null,
    );
  const isCurrent = (settlement: ReceivableSettlement) =>
    round !== null && settlement.roundId === round.id;
  return {
    round: round && { id: round.id, name: round.name },
    current: summarizeSettlements(settlements.filter(isCurrent)),
    earlier: summarizeSettlements(settlements.filter((settlement) => !isCurrent(settlement))),
  };
}
