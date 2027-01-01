import type { PayoutAccountStatus } from '../../../hooks/usePayoutAccountStatus.state';
import { payoutLines, type SettlementTotals } from '../../../lib/receivable';
import { toKRW } from '../_lib';

/** 받을 돈을 언제부터 입금할 수 있는지. 약속한 입금일이 아니라 이체할 수 있게 되는 첫날이다(Q77). */
export function PayoutLines({
  totals,
  account,
  className = '',
}: {
  totals: Pick<SettlementTotals, 'payout'>;
  account: PayoutAccountStatus;
  className?: string;
}) {
  const lines = payoutLines(totals, account);
  if (lines.length === 0) return null;
  return (
    <ul className={`m-0 flex list-none flex-col gap-0.5 p-0 ${className}`}>
      {lines.map(({ text, net }) => (
        <li key={text} className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="break-keep">{text}</span>
          {net !== null && <span className="ml-auto tabular-nums">{toKRW(net)}</span>}
        </li>
      ))}
    </ul>
  );
}
