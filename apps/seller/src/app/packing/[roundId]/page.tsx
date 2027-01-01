'use client';

import type { RoundPackingRow } from '@greenhub/shared';
import { Progress } from '@greenhub/ui/components/progress';
import { ChevronDown, CircleAlert, PackageCheck } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { STATUS_CHIP, STATUS_LABEL } from '@/app/orders/_constants';
import { Button, ButtonLink } from '@/components/Button';
import { CARD_BUTTON, HINT, SUB_BUTTON } from '@/components/form-parts';
import { PillTabs } from '@/components/PillTabs';
import {
  BulkPrepareConfirm,
  BulkPrepareResult,
  bulkPrepareLabel,
} from '@/components/RoundBulkPrepare';
import { RoundLabelPrintLink } from '@/components/RoundLabelPrintLink';
import { RoundPackageLabelsButton } from '@/components/RoundPackageLabelsButton';
import { EmptyState } from '@/components/StateViews';
import { StatusChip } from '@/components/StatusChip';
import { WorkCard } from '@/components/WorkCard';
import { useRoundBulkPrepare } from '@/hooks/useRoundBulkPrepare';
import { useRoundWork } from '@/hooks/useRoundWork';
import {
  type PackingSort,
  packingSortUrl,
  readPackingSort,
  sortPackingRows,
} from '@/lib/packing-order';
import { canBulkPrepare } from '@/lib/round-orders';
import { bulkPrepareOrders, groupPackingRows, packingRowName } from '@/lib/round-packing';
import {
  PackingItems,
  PackingOrderCard,
  PackingRecipient,
  packButtonId,
} from './_components/PackingOrderCard';
import { RoundPackingGate, type RoundPackingView } from './_components/RoundPackingGate';

const n = (value: number) => value.toLocaleString();
const GRID = 'grid grid-cols-1 items-start gap-3 lg:grid-cols-2';
/** 체크하면 다음 주문이 그 자리로 올라온다. 두 번 눌린 손가락이 다음 주문까지 체크하지 않게 잠깐 쉰다. */
const DOUBLE_TAP_MS = 400;
const SORT_TABS: ReadonlyArray<{ key: PackingSort; label: string }> = [
  { key: 'number', label: '주문번호순' },
  { key: 'address', label: '주소순' },
];

function Folded({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group/folded">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-card bg-card px-[18px] font-bold [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown
          className="size-5 shrink-0 text-muted-foreground group-open/folded:rotate-180"
          aria-hidden
        />
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

function CancellingCard({ row, packed }: { row: RoundPackingRow; packed: boolean }) {
  return (
    <article className="rounded-card border-2 border-solid border-(--color-danger) bg-card p-4">
      <p className="m-0 mb-2 flex items-center gap-1.5 font-bold text-(--color-danger)">
        <CircleAlert className="size-5 shrink-0" aria-hidden />
        포장하지 마세요 · 취소 처리 중
      </p>
      <PackingRecipient row={row} />
      <div className="mt-2">
        <PackingItems row={row} />
      </div>
      {packed && (
        <p className="m-0 mt-2 text-sm font-bold break-keep">
          포장했다고 체크한 주문이에요. 따로 빼 두세요.
        </p>
      )}
    </article>
  );
}

function ShippedList({ rows }: { rows: readonly RoundPackingRow[] }) {
  return (
    <WorkCard className="py-2">
      {rows.map((row) => (
        <Link
          key={row.orderId}
          href={`/orders/${encodeURIComponent(row.orderId)}`}
          className="flex min-h-12 items-center justify-between gap-3 border-0 border-solid border-(--color-border) py-2 text-foreground no-underline [&+a]:border-t"
        >
          <span className="min-w-0 break-keep [overflow-wrap:anywhere]">
            <span className="font-bold">{row.addressLabel ?? '주소 없음'}</span>{' '}
            {packingRowName(row)}
          </span>
          <StatusChip tone={STATUS_CHIP[row.status]}>{STATUS_LABEL[row.status]}</StatusChip>
        </Link>
      ))}
    </WorkCard>
  );
}

/** 헤더는 스크롤해도 붙어 있어 남은 개수가 늘 보인다. */
function RemainingCount({ view }: { view: RoundPackingView }) {
  const { packed } = useRoundWork(view.round.id);
  const { toPack } = groupPackingRows(view.rows, packed);
  return (
    <span className="shrink-0 text-lg font-extrabold tabular-nums" role="status">
      {toPack.length > 0 ? `${n(toPack.length)}건 남음` : '남은 주문 없음'}
    </span>
  );
}

/** 모두 준비 시작(Q66). 포장을 마친 뒤 한 번 누르는 버튼이라 목록 끝에 둔다. */
function PrepareAll({ view, unpacked }: { view: RoundPackingView; unpacked: number }) {
  const bulk = useRoundBulkPrepare({
    storeId: view.storeId,
    accessToken: view.accessToken,
    roundOrders: useMemo(() => bulkPrepareOrders(view.rows), [view.rows]),
    onDone: view.refresh,
  });
  const showButton = bulk.running || canBulkPrepare(view.round.status, bulk.targets.length);
  if (!showButton && !bulk.outcomes) return null;

  return (
    <section aria-label="모두 준비 시작" className="mt-3 flex flex-col gap-3">
      <BulkPrepareResult bulk={bulk} />
      {showButton ? (
        <div className="lg:self-end">
          <Button
            className={CARD_BUTTON}
            onClick={bulk.openConfirm}
            disabled={bulk.running || !view.storeId}
          >
            {bulkPrepareLabel(bulk)}
          </Button>
          <p className={`${HINT} mt-2`}>
            {unpacked > 0
              ? `아직 포장하지 않은 주문이 ${n(unpacked)}건 있어요. 모두 포장한 뒤 눌러 주세요.`
              : '눌러야 기사 화면에 나와요.'}
          </p>
        </div>
      ) : (
        <ButtonLink
          render={<Link href="/" />}
          variant="light"
          className={`${SUB_BUTTON} lg:self-end`}
        >
          오늘로 돌아가기
        </ButtonLink>
      )}
      <BulkPrepareConfirm bulk={bulk} unpacked={unpacked} />
    </section>
  );
}

function PackingList({ view }: { view: RoundPackingView }) {
  const { round, rows } = view;
  const work = useRoundWork(round.id);
  // 목록은 주문을 받은 뒤 브라우저에서만 그리므로 주소를 바로 읽어도 된다.
  const [sort, setSort] = useState(() => readPackingSort(window.location.search));
  const groups = groupPackingRows(sortPackingRows(rows, sort), work.packed);
  const { toPack, packed, cancelling, shipped } = groups;
  const lastPackedAt = useRef(0);
  const focusNext = useRef<string | null>(null);

  // 체크한 주문은 아래로 접히므로, 키보드로 쓰는 사람의 초점을 다음 주문으로 옮긴다.
  useEffect(() => {
    if (!focusNext.current) return;
    document.getElementById(packButtonId(focusNext.current))?.focus({ preventScroll: true });
    focusNext.current = null;
  });

  const pack = (row: RoundPackingRow) => {
    const now = Date.now();
    if (now - lastPackedAt.current < DOUBLE_TAP_MS) return;
    lastPackedAt.current = now;
    const index = toPack.indexOf(row);
    focusNext.current = (toPack[index + 1] ?? toPack[index - 1])?.orderId ?? null;
    work.setPacked(row.orderId, true);
  };

  if (rows.length === 0) {
    return (
      <EmptyState
        icon={<PackageCheck size={48} strokeWidth={1.5} />}
        text="이 회차에는 포장할 주문이 없어요."
      />
    );
  }

  const total = toPack.length + packed.length;
  return (
    <>
      <WorkCard>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
          <div className="min-w-[200px] flex-1">
            <p className="m-0 text-sm break-keep text-muted-foreground">{round.name}</p>
            <p className="m-0 font-bold break-keep tabular-nums">
              {total === 0
                ? '포장할 주문이 없어요'
                : toPack.length === 0
                  ? `${n(total)}건 모두 포장했어요`
                  : `${n(total)}건 중 ${n(packed.length)}건 포장했어요`}
            </p>
            {total > 0 && (
              <Progress
                className="mt-2"
                value={Math.round((packed.length / total) * 100)}
                aria-hidden
              />
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <RoundLabelPrintLink roundId={round.id} />
            <RoundPackageLabelsButton round={round} />
          </div>
        </div>
        {work.unsaved && (
          <p className="m-0 mt-2 text-sm break-keep text-(--color-danger)">
            이 기기에 저장하지 못했어요. 화면을 닫으면 체크가 사라져요.
          </p>
        )}
        {round.status === 'OPEN' && (
          <p className={`${HINT} mt-2`}>
            아직 주문을 받고 있어요. 마감한 뒤 포장해야 빠지는 주문이 없어요.
          </p>
        )}
      </WorkCard>

      {/* 기본 주소를 싣지 않는 예전 API면 주소순을 만들 수 없어 고르기를 보이지 않는다. */}
      {rows.some((row) => row.address) && (
        <PillTabs
          ariaLabel="주문 순서"
          size="sm"
          tabs={SORT_TABS}
          value={sort}
          onChange={(next) => {
            setSort(next);
            window.history.replaceState(null, '', packingSortUrl(window.location.pathname, next));
          }}
        />
      )}

      {cancelling.length > 0 && (
        <section aria-label="포장하지 말 주문" className={GRID}>
          {cancelling.map((row) => (
            <CancellingCard key={row.orderId} row={row} packed={work.packed.has(row.orderId)} />
          ))}
        </section>
      )}

      {toPack.length > 0 && (
        <section aria-label="포장할 주문" className={GRID}>
          {toPack.map((row) => (
            <PackingOrderCard
              key={row.orderId}
              row={row}
              packed={false}
              onPacked={() => pack(row)}
            />
          ))}
        </section>
      )}

      {packed.length > 0 && (
        <Folded title={`포장한 주문 ${n(packed.length)}건`}>
          <div className={GRID}>
            {packed.map((row) => (
              <PackingOrderCard
                key={row.orderId}
                row={row}
                packed
                onPacked={() => work.setPacked(row.orderId, false)}
              />
            ))}
          </div>
        </Folded>
      )}
      {shipped.length > 0 && (
        <Folded title={`배송 중이거나 끝난 주문 ${n(shipped.length)}건`}>
          <ShippedList rows={shipped} />
        </Folded>
      )}
      <PrepareAll view={view} unpacked={toPack.length} />
    </>
  );
}

/** 포장 목록(Q56): 한 회차의 주문을 한 화면에서 차례로 포장하고 체크한다. */
export default function PackingPage() {
  const { roundId } = useParams<{ roundId: string }>();
  return (
    <RoundPackingGate
      roundId={roundId}
      title="포장 목록"
      backHref="/"
      right={(view) => <RemainingCount view={view} />}
    >
      {(view) => <PackingList view={view} />}
    </RoundPackingGate>
  );
}
