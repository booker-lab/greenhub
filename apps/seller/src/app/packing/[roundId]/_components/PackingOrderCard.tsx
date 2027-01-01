import type { RoundPackingRow } from '@greenhub/shared';
import { Check } from 'lucide-react';
import Link from 'next/link';
import { INNER_BOX } from '../../../../components/form-parts';
import { StatusChip } from '../../../../components/StatusChip';
import { packingRowName } from '../../../../lib/round-packing';
import { tagPotsByItem } from '../../../../lib/tag-pots';
import { Row } from '../../../orders/[id]/_components/OrderRow';
import { STATUS_CHIP, STATUS_LABEL } from '../../../orders/_constants';

export const packButtonId = (orderId: string) => `pack-${orderId}`;

const place = (row: RoundPackingRow) => row.addressLabel ?? '주소 없음';

/** 상품과 고른 옵션. */
export function PackingItems({ row }: { row: RoundPackingRow }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
      {row.items.map((item, index) => (
        <li
          // biome-ignore lint/suspicious/noArrayIndexKey: 같은 상품을 옵션만 다르게 두 줄로 주문할 수 있고 순서는 서버가 정한다.
          key={`${item.productId}:${index}`}
          className="flex items-start justify-between gap-3"
        >
          <span className="min-w-0 break-keep [overflow-wrap:anywhere]">
            <span className="font-bold">{item.productName}</span>
            {item.options.map((option) => (
              <span key={option} className="block text-sm text-muted-foreground">
                {option}
              </span>
            ))}
          </span>
          <span className="shrink-0 text-lg leading-snug font-bold tabular-nums">
            {item.quantity.toLocaleString()}개
          </span>
        </li>
      ))}
    </ul>
  );
}

/** 받는 곳과 이름. 선물이면 받는 분을 크게, 주문한 분을 아래에 적는다. */
export function PackingRecipient({ row }: { row: RoundPackingRow }) {
  return (
    <div className="min-w-0 flex-1 break-keep [overflow-wrap:anywhere]">
      <h3 className="m-0 text-[21px] leading-tight font-extrabold tracking-[-0.03em]">
        {place(row)}
      </h3>
      <p className="m-0 mt-1 font-bold">{packingRowName(row)}</p>
      {row.recipientName && row.buyerName && (
        <p className="m-0 text-sm text-muted-foreground">선물 · 주문한 분 {row.buyerName}</p>
      )}
    </div>
  );
}

/** 화분마다 달 문구 택의 글. 택이 없는 주문에는 아무것도 그리지 않는다. */
function PackingTags({ row }: { row: RoundPackingRow }) {
  const tagged = tagPotsByItem(row.items);
  if (tagged.length === 0) return null;
  return (
    <div className={`${INNER_BOX} mt-3 flex flex-col gap-1.5`}>
      <p className="m-0 text-sm break-keep text-muted-foreground">
        문구 택 (화분마다 하나씩 달아 주세요)
      </p>
      {tagged.map(({ item, pots }) => (
        <div key={pots[0].pot} className="flex flex-col gap-0.5">
          <p className="m-0 text-sm break-keep [overflow-wrap:anywhere]">{item.productName}</p>
          {pots.map(({ pot, main, sub }) => (
            <div key={pot} className="flex flex-col gap-0.5">
              <Row label={`${pot} 큰 줄`} value={main} bold />
              {sub && <Row label={`${pot} 작은 줄`} value={sub} highlight />}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** 포장할 주문 한 장(work-app-convenience-plan.md Q56). 체크는 이 기기의 메모이고 주문 상태를 바꾸지 않는다. */
export function PackingOrderCard({
  row,
  packed,
  onPacked,
}: {
  row: RoundPackingRow;
  packed: boolean;
  onPacked: (packed: boolean) => void;
}) {
  return (
    <article className="rounded-card bg-card p-[18px]">
      <div className="flex items-start gap-3">
        <PackingRecipient row={row} />
        {/* biome-ignore lint/a11y/useSemanticElements: 56px 단추 모양 체크라 checkbox 역할을 단 버튼을 쓴다. */}
        <button
          type="button"
          role="checkbox"
          id={packButtonId(row.orderId)}
          aria-checked={packed}
          aria-label={`${place(row)} ${packingRowName(row)} 포장했어요`}
          onClick={() => onPacked(!packed)}
          className={`flex size-14 shrink-0 cursor-pointer appearance-none items-center justify-center rounded-[16px] border-2 border-solid p-0 outline-offset-2 focus-visible:outline-2 focus-visible:outline-primary ${
            packed
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-input bg-card hover:bg-frame'
          }`}
        >
          {packed && <Check className="size-7" strokeWidth={3} aria-hidden />}
        </button>
      </div>

      <div className="mt-3 border-0 border-t border-solid border-(--color-border) pt-3">
        <PackingItems row={row} />
      </div>

      <PackingTags row={row} />
      {row.packageLabel && (
        <p className={`${INNER_BOX} m-0 mt-3 px-3.5 py-2.5 [overflow-wrap:anywhere]`}>
          <span className="block text-sm text-muted-foreground">라벨</span>
          <span className="font-bold">{row.packageLabel}</span>
        </p>
      )}
      {row.requestNote && (
        <p className="m-0 mt-2 rounded-[16px] bg-(--color-deadline-surface) px-3.5 py-2.5 whitespace-pre-wrap text-(--color-deadline-text) [overflow-wrap:anywhere]">
          <span className="block text-sm font-bold">요청사항</span>
          {row.requestNote}
        </p>
      )}

      <div className="mt-2 -mb-2 flex items-center justify-between gap-3">
        <Link
          href={`/orders/${encodeURIComponent(row.orderId)}`}
          className="inline-flex min-h-11 items-center text-sm text-muted-foreground tabular-nums underline underline-offset-4"
        >
          주문 {row.orderNumber ?? `#${row.orderId.slice(-8).toUpperCase()}`}
        </Link>
        {row.status === 'PREPARING' && (
          <StatusChip tone={STATUS_CHIP.PREPARING}>{STATUS_LABEL.PREPARING}</StatusChip>
        )}
      </div>
    </article>
  );
}
