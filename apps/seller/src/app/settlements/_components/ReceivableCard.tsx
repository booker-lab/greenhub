import Link from 'next/link';
import type { ReactNode } from 'react';
import { ButtonLink } from '../../../components/Button';
import { SUB_BUTTON } from '../../../components/form-parts';
import { ErrorState, LoadingState } from '../../../components/StateViews';
import { StatusChip } from '../../../components/StatusChip';
import { WorkCard } from '../../../components/WorkCard';
import type { PayoutAccountStatus } from '../../../hooks/usePayoutAccountStatus.state';
import type { MoneyCount, Receivable } from '../../../lib/receivable';
import { STATUS_LABEL } from '../_constants';
import { toKRW } from '../_lib';
import { PayoutLines } from './PayoutLines';
import { settlementStatusTone } from './status-badge';

const moneyText = ({ count, net }: MoneyCount) => `${count.toLocaleString()}건 · ${toKRW(net)}`;

function Row({ label, value, note }: { label: string; value: string; note?: ReactNode }) {
  return (
    <div className="border-0 border-t border-solid border-(--color-border) py-2.5 first:border-t-0">
      <dt className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-bold break-keep">{label}</span>
        <span className="ml-auto font-bold tabular-nums">{value}</span>
      </dt>
      {note && <dd className="m-0 text-sm break-keep text-muted-foreground">{note}</dd>}
    </div>
  );
}

/**
 * 이번 회차 받을 돈(work-app-convenience-plan.md Q59). 지급 보류·취소와 아직 배송하지 않은 주문은
 * 큰 숫자에 넣지 않고 아래에 따로 밝힌다.
 */
export function ReceivableCard({
  receivable,
  account,
  unfinished,
  loading,
  error,
  onRetry,
}: {
  receivable: Receivable | null;
  /** 정산 계좌를 등록했는지. */
  account: PayoutAccountStatus;
  /** 이번 회차에서 배송이 끝나지 않은 주문 수. 모르면 null, 받지 못했으면 'failed'. */
  unfinished: number | 'failed' | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  if (!receivable) {
    // 받지 못한 금액을 0원으로 보이지 않는다.
    return loading ? (
      <LoadingState />
    ) : (
      <ErrorState text={error ?? '받을 돈을 불러오지 못했어요.'} onRetry={onRetry} />
    );
  }

  const { round, earlier } = receivable;
  // 회차 없이 판 옛 정산만 있으면 그 돈이 곧 받을 돈이다.
  const main = round ? receivable.current : earlier;
  const rest = round ? earlier : null;
  const states = (['pending', 'confirmed'] as const).filter((status) => main[status].count > 0);

  return (
    <>
      {error && (
        <ErrorState
          text="최신 정산을 확인하지 못해 이전 내용을 보여 줘요."
          onRetry={onRetry}
          retrying={loading}
        />
      )}
      <WorkCard title={round ? '이번 회차 받을 돈' : '받을 돈'}>
        {round && <p className="m-0 text-sm break-keep text-muted-foreground">{round.name}</p>}
        <p
          className={`m-0 mt-1 text-[36px] leading-[1.25] font-extrabold tracking-[-0.03em] [overflow-wrap:anywhere] tabular-nums ${main.receivable.net === 0 ? 'text-muted-foreground' : ''}`}
        >
          {toKRW(main.receivable.net)}
        </p>
        <PayoutLines totals={main} account={account} className="mt-1 text-base font-bold" />
        {main.payout.dates.length > 1 && main.payout.unknown.count === 0 && (
          <p className="m-0 mt-0.5 text-sm break-keep text-muted-foreground">
            주문마다 입금할 수 있는 날은 ‘주문별 상세’에서 볼 수 있어요.
          </p>
        )}
        {account === 'missing' && main.receivable.count + (rest?.receivable.count ?? 0) > 0 && (
          <ButtonLink
            render={<Link href="/settings/payout-account" />}
            variant="light"
            className={`${SUB_BUTTON} mt-3 w-full`}
          >
            정산 계좌 등록
          </ButtonLink>
        )}
        {states.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {states.map((status) => (
              <StatusChip key={status} tone={settlementStatusTone(status)}>
                {STATUS_LABEL[status]} {main[status].count.toLocaleString()}건
              </StatusChip>
            ))}
          </div>
        )}
        {!round && main.counted.count === 0 && main.held.count === 0 && (
          <p className="m-0 mt-1 text-sm break-keep text-muted-foreground">
            배송이 끝나면 받을 돈과 입금할 수 있는 날이 여기에 나와요.
          </p>
        )}
        <dl className="m-0 mt-3">
          {main.paid.count > 0 && <Row label="이미 받은 돈" value={moneyText(main.paid)} />}
          {main.held.count > 0 && (
            <Row
              label="지급 보류"
              value={moneyText(main.held)}
              note="결제사 취소·분쟁 확인이나 취소·환불이 끝나지 않았어요. 받을 돈에 넣지 않았어요."
            />
          )}
          {main.cancelled.count > 0 && (
            <Row
              label="취소·환불한 주문"
              value={moneyText(main.cancelled)}
              note="받을 돈에 넣지 않았어요."
            />
          )}
          {!!unfinished && (
            <Row
              label="배송이 끝나지 않은 주문"
              value={
                unfinished === 'failed' ? '확인하지 못했어요' : `${unfinished.toLocaleString()}건`
              }
              note={
                main.payout.unknown.count > 0
                  ? '배송이 끝나면 받을 돈에 더해져요.'
                  : '배송이 끝나면 받을 돈에 더해지고 입금할 수 있는 날이 나와요.'
              }
            />
          )}
          {rest && rest.receivable.count > 0 && (
            <Row
              label="지난 회차에서 받을 돈"
              value={moneyText(rest.receivable)}
              note={<PayoutLines totals={rest} account={account} />}
            />
          )}
          {rest && rest.held.count > 0 && (
            <Row label="지난 회차의 지급 보류" value={moneyText(rest.held)} />
          )}
        </dl>
      </WorkCard>
    </>
  );
}
