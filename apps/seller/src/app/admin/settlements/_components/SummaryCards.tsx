'use client';

import type { AdminSettlement, AdminSettlementsSummary } from '@/hooks/useAdmin';
import { ADMIN_TEXT_ACTION } from '../../_components/adminList';
import {
  groupSettlementsByStore,
  settlementStoreAnchor,
  summarizeLoadedBlocks,
  toWon,
  transferablePayout,
} from '../_lib';

interface SummaryCardsProps {
  /** 같은 조건 전체의 서버 합계(목록 "더 보기"와 무관). */
  summary: AdminSettlementsSummary | null;
  loading: boolean;
  error: string | null;
  /** 불러온 정산 행 — 계좌 없음은 서버 합계에 없어 이 행으로 계산한다(2026-11-01 사용자 결정). */
  loadedRows: readonly AdminSettlement[];
  rowsLoading: boolean;
  /** 같은 조건의 정산이 더 있다. 그러면 계좌 없음은 전체 기준이 아니다. */
  hasMore: boolean;
}

// 정산 합계(ui-redesign-plan.md §5.3·§5.6): 지금 할 일인 "이체할 돈"만 초록 카드로 크게, 나머지는 옆에 흰 카드로 둔다.
// 이체할 돈은 지급 대기에서 지급 보류를 뺀 서버 합계이고 "처리할 일"과 같은 계산이다. 계좌가 없는 가게의 돈은 보류가 아니라
// 여기에 들어 있으므로 따로 알리고 그 가게로 가는 버튼을 둔다.

function Cell({
  label,
  value,
  sub,
  tone = 'plain',
  className = '',
}: {
  label: string;
  value: string;
  sub?: string;
  /** main = 초록 카드 하나, problem = 빨간 숫자(회수할 돈이 있을 때). */
  tone?: 'main' | 'plain' | 'problem';
  className?: string;
}) {
  const main = tone === 'main';
  const quiet = main ? 'text-(--todo-sub)' : 'text-muted-foreground';
  return (
    // biome-ignore lint/a11y/useSemanticElements: 입력 묶음(fieldset)이 아닌 합계 칸이다. 로컬 E2E가 role group 이름으로 찾는다.
    <div
      role="group"
      aria-label={label}
      className={`flex min-w-0 flex-col justify-center rounded-card ${main ? 'bg-(--todo) p-[18px] text-(--todo-on)' : 'bg-card px-4 py-3'} ${className}`}
    >
      <p className={`m-0 text-sm ${quiet}`}>{label}</p>
      <p
        className={`m-0 font-extrabold tracking-[-0.03em] tabular-nums [overflow-wrap:anywhere] ${main ? 'text-[28px] leading-[1.35]' : 'text-[20px] leading-[1.4]'} ${tone === 'problem' ? 'text-(--color-danger)' : ''}`}
      >
        {value}
      </p>
      {sub && <p className={`m-0 text-xs break-keep ${quiet}`}>{sub}</p>}
    </div>
  );
}

/** 계좌가 없어 이체할 수 없는 가게. 누르면 목록의 그 가게로 옮겨 간다. */
function NoAccountNote({
  label,
  rows,
  amount,
  basis,
}: {
  /** 큰 금액의 이름. */
  label: string;
  rows: readonly AdminSettlement[];
  amount: number;
  basis: string;
}) {
  const stores = groupSettlementsByStore(rows).filter(
    (group) => group.payoutAccount === null && group.payableCount > 0,
  );
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-3 text-sm break-keep">
      <p className="m-0">
        {label}에 정산 계좌가 없어 이체할 수 없는 {toWon(amount)}이 들어 있습니다
        {basis && ` (${basis})`}.
      </p>
      {stores.map((group) => (
        <button
          key={group.storeId}
          type="button"
          onClick={() => {
            const target = document.getElementById(settlementStoreAnchor(group.storeId));
            target?.scrollIntoView({ block: 'start' });
            target?.focus({ preventScroll: true });
          }}
          className={`${ADMIN_TEXT_ACTION} text-(--color-primary-dark)`}
        >
          {group.storeName} {toWon(group.netAmount)}
        </button>
      ))}
    </div>
  );
}

export function SummaryCards({
  summary,
  loading,
  error,
  loadedRows,
  rowsLoading,
  hasMore,
}: SummaryCardsProps) {
  if (error !== null && !loading) {
    return (
      <p className="m-0 mb-4 text-sm text-(--color-danger)">
        합계를 불러오지 못했습니다. ({error})
      </p>
    );
  }
  if (!summary) return null;
  const pending = loading ? '…' : undefined;
  const loadedBasis = `불러온 ${loadedRows.length}건 기준`;
  const { noAccount, held: loadedHeld } = summarizeLoadedBlocks(loadedRows);
  // 이전 API는 보류 합계를 주지 않는다. 그때는 뺀 금액인 척하지 않고 이전 이름("지급할 금액")으로 보인다.
  const { payable, held } = summary;
  const main = held ? transferablePayout({ payable, held }) : payable;
  const mainLabel = held ? '이체할 돈' : '지급할 금액';
  const mainNote = held
    ? noAccount.count > 0
      ? ' · 계좌 없는 금액 포함'
      : ''
    : ' · 계좌 없음·지급 보류 포함';
  return (
    <>
      {/* biome-ignore lint/a11y/useSemanticElements: 입력 묶음(fieldset)이 아닌 합계 칸 묶음이다. 로컬 E2E가 role group 이름으로 찾는다. */}
      <div
        role="group"
        aria-label="정산 합계"
        className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-[1.4fr_1fr_1fr_1fr]"
      >
        <Cell
          label={mainLabel}
          value={pending ?? toWon(main.netAmount)}
          sub={`${main.count}건${mainNote}`}
          // 초록 카드는 지금 할 일에만 쓴다(§5.3). 지급할 것이 없으면 옆 카드와 같은 흰 카드다.
          tone={main.count > 0 ? 'main' : 'plain'}
          className="col-span-2 lg:col-span-1 lg:row-span-2"
        />
        <Cell
          label="지급 보류"
          value={pending ?? toWon((held ?? loadedHeld).netAmount)}
          sub={
            held ? `${held.count}건 · 이체하지 않는 돈` : `${loadedHeld.count}건 · ${loadedBasis}`
          }
        />
        <Cell
          label="지급 완료"
          value={pending ?? toWon(summary.paid.netAmount)}
          sub={`${summary.paid.count}건`}
        />
        <Cell
          label="회수할 금액"
          value={pending ?? toWon(summary.recovery.amount)}
          sub={`${summary.recovery.count}건 · 지급 뒤 환불`}
          tone={summary.recovery.count > 0 ? 'problem' : 'plain'}
        />
        <Cell
          label="계좌 없음"
          value={rowsLoading ? '…' : toWon(noAccount.netAmount)}
          sub={`${noAccount.count}건${hasMore ? ` · ${loadedBasis}` : ''}`}
        />
        <Cell
          label="플랫폼 수수료"
          value={pending ?? toWon(summary.platformFee)}
          sub="지급 대기 + 지급 완료"
          className="col-span-2"
        />
      </div>
      {!rowsLoading && noAccount.count > 0 && (
        <NoAccountNote
          label={mainLabel}
          rows={loadedRows}
          amount={noAccount.netAmount}
          basis={hasMore ? loadedBasis : ''}
        />
      )}
      {summary.truncated && (
        <p className="m-0 mb-3 text-xs text-(--color-danger)">
          정산이 너무 많아 합계가 일부만 계산됐습니다. 기간이나 가게를 좁혀 주세요.
        </p>
      )}
    </>
  );
}
