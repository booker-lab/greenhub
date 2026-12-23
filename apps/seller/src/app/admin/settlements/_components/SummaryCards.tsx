'use client';

import type { AdminSettlement, AdminSettlementsSummary } from '@/hooks/useAdmin';
import { summarizeLoadedBlocks, toWon } from '../_lib';

interface SummaryCardsProps {
  /** 같은 조건 전체의 서버 합계(목록 "더 보기"와 무관). */
  summary: AdminSettlementsSummary | null;
  loading: boolean;
  error: string | null;
  /** 불러온 정산 행 — 계좌 없음·지급 보류 칸은 서버 합계에 없어 이 행으로 계산한다(2026-11-01 사용자 결정). */
  loadedRows: readonly AdminSettlement[];
}

// 정산 합계(ui-redesign-plan.md §5.3·§5.6): 지금 할 일인 "지급할 금액"만 초록 카드로 크게, 나머지는 옆에 흰 카드로 둔다.
// 지급할 금액은 서버 합계(확정 전부)라 계좌 없음·지급 보류를 포함한다고 밝히고, 그 둘은 불러온 행 기준이라고 밝힌다.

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

export function SummaryCards({ summary, loading, error, loadedRows }: SummaryCardsProps) {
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
  const blocks = summarizeLoadedBlocks(loadedRows);
  return (
    <>
      {/* biome-ignore lint/a11y/useSemanticElements: 입력 묶음(fieldset)이 아닌 합계 칸 묶음이다. 로컬 E2E가 role group 이름으로 찾는다. */}
      <div
        role="group"
        aria-label="정산 합계"
        className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-[1.4fr_1fr_1fr_1fr]"
      >
        <Cell
          label="지급할 금액"
          value={pending ?? toWon(summary.payable.netAmount)}
          sub={`${summary.payable.count}건 · 계좌 없음·지급 보류 포함`}
          // 초록 카드는 지금 할 일에만 쓴다(§5.3). 지급할 것이 없으면 옆 카드와 같은 흰 카드다.
          tone={summary.payable.count > 0 ? 'main' : 'plain'}
          className="col-span-2 lg:col-span-1 lg:row-span-2"
        />
        <Cell
          label="지급 보류"
          value={toWon(blocks.held.netAmount)}
          sub={`${blocks.held.count}건 · ${loadedBasis}`}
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
          value={toWon(blocks.noAccount.netAmount)}
          sub={`${blocks.noAccount.count}건 · ${loadedBasis}`}
        />
        <Cell
          label="플랫폼 수수료"
          value={pending ?? toWon(summary.platformFee)}
          sub="지급할 금액 + 지급 완료"
          className="col-span-2"
        />
      </div>
      {summary.truncated && (
        <p className="m-0 mb-3 text-xs text-(--color-danger)">
          정산이 너무 많아 합계가 일부만 계산됐습니다. 기간이나 가게를 좁혀 주세요.
        </p>
      )}
    </>
  );
}
