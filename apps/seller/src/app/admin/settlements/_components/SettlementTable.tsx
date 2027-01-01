'use client';

import { useState } from 'react';
import type { AdminPayoutAccount, AdminSettlement } from '@/hooks/useAdmin';
import { StatusChip } from '../../../../components/StatusChip';
import { AdminCard, type AdminColumn, AdminTable } from '../../_components/AdminTable';
import {
  ADMIN_ACTION_PENDING,
  ADMIN_SUB,
  ADMIN_TEXT_ACTION,
  AdminListNotice,
  AdminMissing,
} from '../../_components/adminList';
import { copyText } from '../../../../lib/clipboard';
import {
  ADMIN_SETTLEMENT_STATUS_LABEL,
  canPay,
  groupSettlementsByStore,
  holdReasonText,
  isTransferable,
  maskAccountNumber,
  orderLabel,
  SETTLEMENT_CHIP_TONE,
  type SettlementStoreGroup,
  settlementStoreAnchor,
  toDateOnly,
  toWon,
} from '../_lib';

interface SettlementTableProps {
  settlements: AdminSettlement[];
  loading: boolean;
  processingId: string | null;
  onPay: (id: string) => void;
}

// 지급은 가게별 카드로 묶어 보여 준다(운영자는 가게마다 한 번 이체한다). 카드 머리에 가게 · 정산 계좌(은행 · 가린 번호 ·
// 예금주 · 복사) · 이체할 돈(지급 보류를 뺀 지급 대기 행만)을 쓰고, 뺀 지급 보류는 그 아래에
// 건수와 금액으로 밝힌다. 그 밑에 정산 행을 둔다. 지급 완료 기록은 정산 1건 단위다(Q16).
// 계좌가 없는 가게는 빨간 "계좌 미등록 · 지급 불가"와 표시만 하는 "계좌 등록 요청 필요"를 둔다(요청 API 없음).

function feeRateLabel(rows: readonly AdminSettlement[]): string | null {
  const rates = new Set(
    rows.map((row) => row.platformFeeRate).filter((r) => typeof r === 'number'),
  );
  if (rates.size !== 1) return null;
  const [rate] = [...rates] as number[];
  return `${Math.round(rate * 1000) / 10}%`;
}

function formula(total: number, fee: number, rate: string | null): string {
  return `거래액 ${total.toLocaleString('ko-KR')} − 수수료 ${fee.toLocaleString('ko-KR')}${rate ? ` (${rate})` : ''}`;
}

function PayoutAccount({ account }: { account: AdminPayoutAccount | null }) {
  const [copied, setCopied] = useState<'idle' | 'done' | 'failed'>('idle');
  if (!account) {
    return (
      <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
        <StatusChip tone="problem">계좌 미등록 · 지급 불가</StatusChip>
        <span className="text-sm text-muted-foreground">계좌 등록 요청 필요</span>
      </span>
    );
  }
  const copy = async () => {
    const result = await copyText(account.accountNumber);
    setCopied(result === 'failed' ? 'failed' : 'done');
  };
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
      <span className="whitespace-nowrap">{account.bankName}</span>
      <span className="whitespace-nowrap tabular-nums">
        {maskAccountNumber(account.accountNumber)}
      </span>
      <span className="whitespace-nowrap">· 예금주 {account.accountHolder}</span>
      <button
        type="button"
        onClick={copy}
        aria-label={`${account.bankName} 계좌번호 전체 복사`}
        className={`${ADMIN_TEXT_ACTION} -my-1.5 text-(--color-primary-dark)`}
      >
        {copied === 'done' ? '복사됨' : copied === 'failed' ? '복사 실패' : '복사'}
      </button>
    </span>
  );
}

function RowStatus({ s }: { s: AdminSettlement }) {
  const hold = holdReasonText(s);
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <StatusChip tone={SETTLEMENT_CHIP_TONE[s.status] ?? 'done'}>
        {ADMIN_SETTLEMENT_STATUS_LABEL[s.status] ?? s.status}
      </StatusChip>
      {s.recoveryRequired && (
        <StatusChip tone="problem">회수 필요 {toWon(s.recoveryAmount ?? s.netAmount)}</StatusChip>
      )}
      {hold && (
        <>
          <StatusChip tone="prep">지급 보류</StatusChip>
          <span className="text-xs break-keep text-muted-foreground">{hold}</span>
        </>
      )}
    </span>
  );
}

/** 지급 완료 기록 — 지급 대기(confirmed)이고 보류·계좌 없음이 아닐 때만 글자 버튼. 기록은 돈을 보내지 않는다. */
function PayAction({
  s,
  processingId,
  onPay,
}: {
  s: AdminSettlement;
  processingId: string | null;
  onPay: (id: string) => void;
}) {
  if (!canPay(s)) return null;
  if (processingId === s.id) {
    return <span className={ADMIN_ACTION_PENDING}>처리 중…</span>;
  }
  return (
    <button
      type="button"
      onClick={() => onPay(s.id)}
      disabled={processingId !== null}
      aria-label={`주문 ${orderLabel(s)} 지급 완료 기록`}
      className={`${ADMIN_TEXT_ACTION} text-(--color-primary-dark)`}
    >
      지급 완료 기록…
    </button>
  );
}

/** 묶음 줄의 건수 — 이체할 지급 대기 건수와 불러온 전체 건수. */
function groupCountLabel(group: SettlementStoreGroup): string {
  return group.payableCount > 0
    ? `지급 대기 ${group.payableCount}건 · 전체 ${group.rows.length}건`
    : `지급 대기 없음 · 전체 ${group.rows.length}건`;
}

/** 묶음 합계에서 뺀 지급 보류 — 합계 바로 아래에 건수와 금액을 쓴다. 없으면 그리지 않는다. */
function HeldNote({ group }: { group: SettlementStoreGroup }) {
  if (group.held.count === 0) return null;
  return (
    <p className={`${ADMIN_SUB} tabular-nums`}>
      <span className="whitespace-nowrap">지급 보류 {group.held.count}건</span>{' '}
      <span className="whitespace-nowrap">{toWon(group.held.netAmount)} 제외</span>
    </p>
  );
}

function GroupHeader({ group }: { group: SettlementStoreGroup }) {
  const rate = feeRateLabel(group.rows.filter(isTransferable));
  return (
    <div className="mb-2 flex flex-wrap items-start justify-between gap-x-6 gap-y-2 break-keep">
      <div className="min-w-0">
        <h2 className="m-0 text-[19px] leading-[1.4] font-bold [overflow-wrap:anywhere]">
          {group.storeName}
        </h2>
        <p className={ADMIN_SUB}>{groupCountLabel(group)}</p>
        <PayoutAccount account={group.payoutAccount} />
      </div>
      {(group.payableCount > 0 || group.held.count > 0) && (
        <div className="tabular-nums lg:text-right">
          {group.payableCount > 0 && (
            <>
              <p className={ADMIN_SUB}>지급 대기 합계</p>
              <p className="m-0 text-[19px] leading-[1.4] font-extrabold">
                {toWon(group.netAmount)}
              </p>
              <p className={ADMIN_SUB}>{formula(group.totalAmount, group.platformFee, rate)}</p>
            </>
          )}
          <HeldNote group={group} />
        </div>
      )}
    </div>
  );
}

/** 보통 번호는 덩어리로, 20자 넘는 번호(옛 주문 ID 등)만 넘칠 때 줄을 바꿔 금액을 밀어내지 않는다. */
function OrderNumber({ s }: { s: AdminSettlement }) {
  const label = orderLabel(s);
  return (
    <span
      className={`tabular-nums ${label.length > 20 ? '[overflow-wrap:anywhere]' : 'whitespace-nowrap'}`}
    >
      {label}
    </span>
  );
}

export function SettlementTable({
  settlements,
  loading,
  processingId,
  onPay,
}: SettlementTableProps) {
  if (loading && settlements.length === 0) {
    return <AdminListNotice>불러오는 중...</AdminListNotice>;
  }
  if (settlements.length === 0) return <AdminListNotice>정산 내역이 없습니다.</AdminListNotice>;

  const dateOf = (s: AdminSettlement) => toDateOnly(s.settledAt);
  // 가게마다 표가 따로라 칸 폭을 정해 세로줄을 맞춘다.
  const columns: AdminColumn<AdminSettlement>[] = [
    { key: 'status', label: '상태', cell: (s) => <RowStatus s={s} /> },
    {
      key: 'order',
      label: '정산일 · 주문번호',
      className: 'w-[22%]',
      cell: (s) => (
        <>
          <p className="m-0 whitespace-nowrap tabular-nums">{dateOf(s) ?? <AdminMissing />}</p>
          <p className={ADMIN_SUB}>
            <OrderNumber s={s} />
          </p>
        </>
      ),
    },
    {
      key: 'total',
      label: '거래액',
      align: 'right',
      className: 'w-[13%] whitespace-nowrap',
      cell: (s) => toWon(s.totalAmount),
    },
    {
      key: 'fee',
      label: '수수료',
      align: 'right',
      className: 'w-[12%] whitespace-nowrap',
      cell: (s) => toWon(s.platformFee),
    },
    {
      key: 'net',
      label: '지급액',
      align: 'right',
      className: 'w-[13%] font-bold whitespace-nowrap',
      cell: (s) => toWon(s.netAmount),
    },
    {
      key: 'actions',
      label: '처리',
      srOnly: true,
      align: 'right',
      className: 'w-[140px]',
      cell: (s) => <PayAction s={s} processingId={processingId} onPay={onPay} />,
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      {groupSettlementsByStore(settlements).map((group) => (
        <section
          key={group.storeId}
          id={settlementStoreAnchor(group.storeId)}
          tabIndex={-1}
          aria-label={group.storeName}
          className="scroll-mt-20 rounded-card bg-card p-[18px] outline-none focus-visible:outline-2 focus-visible:outline-primary"
        >
          <GroupHeader group={group} />
          <AdminTable
            bare
            rows={group.rows}
            rowKey={(s) => s.id}
            columns={columns}
            label={`${group.storeName} 정산`}
            renderCard={(s) => (
              <AdminCard
                status={<RowStatus s={s} />}
                title={
                  <span className="text-sm">
                    <OrderNumber s={s} />
                  </span>
                }
                value={toWon(s.netAmount)}
              >
                <p className="m-0 tabular-nums">정산일 {dateOf(s) ?? '–'}</p>
                <p className="m-0 text-xs tabular-nums">
                  {formula(s.totalAmount, s.platformFee, null)}
                </p>
                {canPay(s) && (
                  <div className="-mr-2 -mb-2 flex justify-end">
                    <PayAction s={s} processingId={processingId} onPay={onPay} />
                  </div>
                )}
              </AdminCard>
            )}
          />
        </section>
      ))}
    </div>
  );
}
