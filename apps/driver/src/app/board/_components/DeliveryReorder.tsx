'use client';

import { cn } from '@greenhub/ui/lib/utils';
import { useEffect, useId, useRef, useState } from 'react';
import { AppButton } from '@/components/app-button';
import { actionBar, card, sectionTitle, text } from '@/components/look';
import type { DriverListOrder } from '@/components/OrderCard';
import { addressHeadline, splitDeliveryAddress } from '@/lib/address-parts';
import {
  type DeliveryMove,
  type DeliveryStop,
  isDeliveryOrderUnsaved,
  moveDelivery,
} from '@/lib/delivery-order';

// 배송 순서 바꾸기(work-app-convenience-plan.md Q61). 장갑 낀 손으로도 쓰게 끌지 않고, 한 곳을 고른 뒤 화면 아래 고정된
// 큰 버튼으로 옮긴다. 버튼을 행마다 두면 옮긴 행이 손가락 밑에서 빠져나가 다음 누름이 다른 곳을 되돌린다.

/** 순서를 정하는 데 쓰는 칸. 배송 목록과 받아 둔 배송표가 함께 쓴다. */
type ReorderStop = Pick<DriverListOrder, 'id' | 'deliveryMethod' | 'hubName' | 'hubAddress'> &
  Pick<DeliveryStop, 'address' | 'deliveryAddress'>;

function stopTitle(order: ReorderStop): { title: string; context: string | null } {
  if (order.deliveryMethod === 'hub') {
    return { title: order.hubName ?? '거점', context: order.hubAddress ?? null };
  }
  const parts = splitDeliveryAddress(order.address, order.deliveryAddress?.address);
  return parts ? addressHeadline(parts) : { title: '주소 없음', context: null };
}

export function DeliveryReorder({
  stops,
  customized,
  onChange,
  onReset,
  onDone,
}: {
  /** 지금 순서의 배송 중 주문. */
  stops: ReorderStop[];
  /** 기사가 정한 순서인가. 아니면 주소순이다. */
  customized: boolean;
  onChange: (orderIds: string[]) => void;
  onReset: () => void;
  onDone: () => void;
}) {
  const name = useId();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedRowRef = useRef<HTMLLabelElement>(null);
  const ids = stops.map((order) => order.id);
  const position = selectedId === null ? -1 : ids.indexOf(selectedId);
  const selected = position === -1 ? null : stops[position];

  // 옮긴 곳이 화면 밖으로 나가면 따라간다.
  useEffect(() => {
    if (position !== -1) selectedRowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [position]);

  const move = (to: DeliveryMove) => {
    if (selected) onChange(moveDelivery(ids, selected.id, to));
  };
  const isFirst = position <= 0;
  const isLast = position === -1 || position === stops.length - 1;

  return (
    <>
      <main className="flex-1 px-3.5 pb-6 [word-break:keep-all]">
        <div className="mb-3 flex items-start justify-between gap-3 px-1">
          <div>
            <h2 className={sectionTitle}>배송 순서 바꾸기</h2>
            <p className={cn(text, 'text-sm text-(--driver-text-muted)')}>
              {isDeliveryOrderUnsaved()
                ? '이 휴대폰에 저장할 수 없어, 앱을 닫으면 주소순으로 돌아가요.'
                : '이 휴대폰에만 저장돼요. 다른 기기에서는 보이지 않아요.'}
            </p>
          </div>
          <AppButton tone="soft" className="shrink-0" onClick={onDone}>
            완료
          </AppButton>
        </div>
        <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
          <legend className="sr-only">옮길 배송지</legend>
          {stops.map((order, index) => {
            const { title, context } = stopTitle(order);
            const checked = index === position;
            return (
              <label
                key={order.id}
                ref={checked ? selectedRowRef : undefined}
                data-testid={`driver-reorder-${order.id}`}
                // 위에 붙은 탭과 아래 고정 버튼에 가리지 않는 자리까지 따라간다.
                className={cn(
                  card,
                  'flex min-h-16 scroll-mt-24 scroll-mb-64 cursor-pointer items-center gap-3 px-[18px] py-3 text-(--color-text) focus-within:outline-2 focus-within:outline-(--ring)',
                  checked && 'bg-(--driver-soft) text-(--driver-soft-ink)',
                )}
              >
                <input
                  type="radio"
                  name={name}
                  className="m-0 size-6 shrink-0"
                  style={{ accentColor: 'var(--brand)' }}
                  checked={checked}
                  onChange={() => setSelectedId(order.id)}
                />
                <span className="min-w-6 shrink-0 text-center text-[17px]/[1.4] font-extrabold tabular-nums">
                  {index + 1}
                </span>
                <span className="flex min-w-0 flex-1 flex-col [overflow-wrap:anywhere]">
                  <span className="text-[17px]/[1.4] font-bold tabular-nums">{title}</span>
                  {context && (
                    <span className={cn('text-sm', !checked && 'text-(--driver-text-muted)')}>
                      {context}
                    </span>
                  )}
                </span>
              </label>
            );
          })}
        </fieldset>
        {customized && (
          <div className="mt-3">
            <AppButton tone="card" size="md" fullWidth onClick={onReset}>
              주소순으로 되돌리기
            </AppButton>
          </div>
        )}
      </main>
      <div className={actionBar}>
        <p
          role="status"
          className={cn(text, 'mb-2 text-center text-sm font-bold tabular-nums')}
          style={{ color: 'var(--color-text)', wordBreak: 'keep-all' }}
        >
          {selected
            ? `${stopTitle(selected).title} · ${stops.length}곳 중 ${position + 1}번째`
            : '옮길 배송지를 골라 주세요'}
        </p>
        <div className="flex gap-2">
          <MoveButton label="맨 위로" off={isFirst} onClick={() => move('first')} />
          <MoveButton label="위로" off={isFirst} onClick={() => move('up')} />
          <MoveButton label="아래로" off={isLast} onClick={() => move('down')} />
        </div>
      </div>
    </>
  );
}

/** 끝에 닿아 꺼질 때도 초점이 사라지지 않게 disabled 대신 aria-disabled를 쓴다. */
function MoveButton({ label, off, onClick }: { label: string; off: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-disabled={off}
      className={cn(
        'h-16 min-w-0 flex-1 cursor-pointer touch-manipulation appearance-none rounded-[18px] border-0 bg-primary px-2 text-lg font-bold text-primary-foreground',
        off && 'cursor-not-allowed bg-ui-gray-2 text-ui-gray-5',
      )}
      onClick={() => {
        if (!off) onClick();
      }}
    >
      {label}
    </button>
  );
}
