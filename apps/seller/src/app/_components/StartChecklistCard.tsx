'use client';

import { Check, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { WorkCard } from '@/components/WorkCard';
import { START_CHECKLIST_STATUS_LABEL, type StartChecklist } from './start-checklist';

/**
 * 새 가게 시작 체크리스트(상품 등록·판매 회차·정산 계좌). 오늘과 주문 관리에 같은 카드를 둔다.
 * 판정은 start-checklist.ts가 하고, 셋 다 완료면(또는 아직 조회 중이기만 하면) 아무것도 그리지 않는다.
 */
export function StartChecklistCard({ checklist }: { checklist: StartChecklist }) {
  if (!checklist.visible) return null;

  return (
    <WorkCard title="시작 체크리스트">
      <p className="m-0 mt-1 text-sm break-keep text-muted-foreground">
        판매를 시작하려면 아래 준비를 마쳐 주세요. 모두 마치면 이 안내는 사라져요.
      </p>
      <ul className="m-0 mt-2 list-none p-0">
        {checklist.items.map((item) => {
          const statusLabel = START_CHECKLIST_STATUS_LABEL[item.status];
          const done = item.status === 'done';
          return (
            <li
              key={item.key}
              className="border-0 border-solid border-(--color-border) [&+li]:border-t"
            >
              <Link
                href={item.href}
                aria-label={`${item.label} ${statusLabel}, 바로가기`}
                className="flex min-h-11 items-center gap-2.5 py-2 text-foreground no-underline"
              >
                <span
                  aria-hidden
                  className={`flex size-6 shrink-0 items-center justify-center rounded-full ${
                    done
                      ? 'bg-(--nav-on) text-(--nav-on-text)'
                      : 'border-2 border-solid border-(--input)'
                  }`}
                >
                  {done && <Check className="size-4" strokeWidth={3} />}
                </span>
                <span className={`flex-1 ${done ? 'text-muted-foreground' : 'font-bold'}`}>
                  {item.label}
                </span>
                <span
                  className={`shrink-0 text-sm ${item.status === 'unknown' ? 'text-(--color-danger)' : 'text-muted-foreground'}`}
                >
                  {statusLabel}
                </span>
                <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          );
        })}
      </ul>
    </WorkCard>
  );
}
