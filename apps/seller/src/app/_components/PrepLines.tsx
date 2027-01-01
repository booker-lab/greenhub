'use client';

import { CardLink, WorkCard } from '@/components/WorkCard';
import type { PrepBuckets, PrepLine } from '@/lib/prep';

function PrepRow({ line, problem }: { line: PrepLine; problem?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 border-0 border-solid border-(--color-border) py-2.5 [&+div]:border-t">
      <span className="min-w-0 break-keep [overflow-wrap:anywhere]">
        <span className="font-bold">{line.productName}</span>
        {line.selectionLabel && (
          <span className="ml-1.5 text-sm text-muted-foreground">({line.selectionLabel})</span>
        )}
      </span>
      <span
        className={`shrink-0 text-lg font-bold tabular-nums ${problem ? 'text-(--color-danger)' : ''}`}
      >
        {line.quantity}개
      </span>
    </div>
  );
}

/** 일반(회차 아님) 주문의 오늘 준비 물량과 발송 지연. 오늘 화면과 준비 물량 화면이 함께 쓴다. */
export function PrepLines({ today, delayed }: PrepBuckets) {
  const todayLabel = new Date().toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
  const todayTotal = today.reduce((sum, line) => sum + line.quantity, 0);

  return (
    <>
      {today.length > 0 && (
        <WorkCard title={`오늘 준비 물량 (${todayLabel})`}>
          <div className="mt-2">
            {today.map((line) => (
              <PrepRow key={line.productId} line={line} />
            ))}
          </div>
          <p className="m-0 border-0 border-t border-solid border-(--color-border) pt-2.5 text-right text-sm font-bold text-muted-foreground tabular-nums">
            {today.length}개 상품 · 총 {todayTotal}개
          </p>
        </WorkCard>
      )}
      {delayed.length > 0 && (
        <WorkCard
          title={<span className="text-(--color-danger)">발송 지연 (배송일 경과)</span>}
          aside={<CardLink href="/orders?tab=ACTION_REQUIRED">주문 관리에서 처리하기</CardLink>}
        >
          <div className="mt-2">
            {delayed.map((line) => (
              <PrepRow key={line.productId} line={line} problem />
            ))}
          </div>
        </WorkCard>
      )}
    </>
  );
}
