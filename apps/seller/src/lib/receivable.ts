import type { RoundPackingRow, SaleRound, SettlementStatus } from '@greenhub/shared';

// 판매자가 받을 돈(work-app-convenience-plan.md Q59). 정산 화면과 "오늘" 화면이 같은 기준을 쓴다.
// 금액은 서버가 만든 정산(배송 완료 주문마다 1건)의 판매자 지급액을 더하기만 하고, 수수료를 다시 계산하지 않는다.

export interface ReceivableSettlement {
  id: string;
  orderId: string;
  /** 2026-10 이후 생성된 회차 주문의 정산만 있다. */
  roundId?: string | null;
  status: SettlementStatus;
  totalAmount: number;
  platformFee: number;
  netAmount: number;
}

interface HoldIssue {
  orderId: string;
  type: string;
  status: string;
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
  /** 지급 보류와 취소를 뺀 주문의 매출·수수료·정산액. */
  counted: { count: number; sales: number; fee: number; net: number };
}

const isUnpaid = (settlement: Pick<ReceivableSettlement, 'status'>) =>
  settlement.status === 'pending' || settlement.status === 'confirmed';

/**
 * 지급이 보류되는 주문. 서버가 정산을 확정·지급하지 않는 기준과 같다
 * (열린 결제사 취소·분쟁 기록, 취소·환불이 끝나지 않은 주문).
 */
export function findHeldOrderIds(
  rows: Iterable<Pick<RoundPackingRow, 'orderId' | 'cancelling'>>,
  issues: readonly HoldIssue[],
): Set<string> {
  const held = new Set<string>();
  for (const row of rows) if (row.cancelling) held.add(row.orderId);
  for (const issue of issues) {
    if (issue.type === 'PROVIDER_REVERSAL_DETECTED' && issue.status === 'OPEN') {
      held.add(issue.orderId);
    }
  }
  return held;
}

export function summarizeSettlements(
  settlements: readonly ReceivableSettlement[],
  heldOrderIds: ReadonlySet<string>,
): SettlementTotals {
  const zero = (): MoneyCount => ({ count: 0, net: 0 });
  const totals: SettlementTotals = {
    receivable: zero(),
    pending: zero(),
    confirmed: zero(),
    paid: zero(),
    held: zero(),
    cancelled: zero(),
    counted: { count: 0, sales: 0, fee: 0, net: 0 },
  };
  const add = (to: MoneyCount, net: number) => {
    to.count += 1;
    to.net += net;
  };
  for (const settlement of settlements) {
    const { status, netAmount } = settlement;
    if (isUnpaid(settlement) && heldOrderIds.has(settlement.orderId)) {
      add(totals.held, netAmount);
      continue;
    }
    add(totals[status], netAmount);
    if (status === 'cancelled') continue;
    if (isUnpaid(settlement)) add(totals.receivable, netAmount);
    totals.counted.count += 1;
    totals.counted.sales += settlement.totalAmount;
    totals.counted.fee += settlement.platformFee;
    totals.counted.net += netAmount;
  }
  return totals;
}

/** 지급 보류와 남은 배송을 가리려면 주문을 읽어야 하는 회차. 정산은 최신순이다. */
export function roundIdsToCheck(settlements: readonly ReceivableSettlement[]): string[] {
  const latest = settlements.find((settlement) => settlement.roundId)?.roundId;
  const unpaid = settlements.filter(isUnpaid).map((settlement) => settlement.roundId);
  return [...new Set([latest, ...unpaid].filter((id): id is string => Boolean(id)))];
}

const FINISHED: ReadonlySet<string> = new Set([
  'DELIVERED',
  'PICKED_UP',
  'REVIEWED',
  'CLOSED_UNDELIVERED',
  'CANCELLED',
]);

export interface Receivable {
  /** 배송이 끝난 주문이 있는 가장 늦은 회차. 정산이 없으면 null. */
  round: { id: string; name: string } | null;
  /** 이번 회차. */
  current: SettlementTotals;
  /** 이번 회차가 아닌 모든 정산(회차를 모르는 옛 정산 포함). */
  earlier: SettlementTotals;
  /** 이번 회차에서 배송이 끝나지 않아 아직 정산이 없는 주문 수. 모르면 null. */
  unfinishedCount: number | null;
  heldOrderIds: ReadonlySet<string>;
}

export function buildReceivable({
  rounds,
  settlements,
  rows,
  issues,
}: {
  rounds: ReadonlyArray<
    Pick<SaleRound, 'id' | 'name'> & { schedule: Pick<SaleRound['schedule'], 'deliveryStartAt'> }
  >;
  settlements: readonly ReceivableSettlement[];
  /** 회차 ID → 그 회차의 주문(포장 목록 조회). */
  rows: ReadonlyMap<string, readonly RoundPackingRow[]>;
  issues: readonly HoldIssue[];
}): Receivable {
  const heldOrderIds = findHeldOrderIds([...rows.values()].flat(), issues);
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
  const roundRows = round ? rows.get(round.id) : undefined;
  return {
    round: round && { id: round.id, name: round.name },
    current: summarizeSettlements(settlements.filter(isCurrent), heldOrderIds),
    earlier: summarizeSettlements(
      settlements.filter((settlement) => !isCurrent(settlement)),
      heldOrderIds,
    ),
    unfinishedCount: roundRows
      ? roundRows.filter((row) => !row.cancelling && !FINISHED.has(row.status)).length
      : null,
    heldOrderIds,
  };
}
