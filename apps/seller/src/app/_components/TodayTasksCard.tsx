'use client';

import type { Order, Product } from '@greenhub/shared';
import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { Button } from '../../components/Button';
import { DashboardCard } from '../../components/DashboardCard';
import { buildTodayTasks, type TaskRound } from './today-tasks';

// ① 외형 유지(UI 교체 P4): Mantine Text·Stack·UnstyledButton과 같은 값을 Tailwind로 그린다.
const TEXT = 'm-0 p-0 text-base font-normal';
const UNSTYLED_BUTTON =
  'cursor-pointer appearance-none border-0 bg-transparent p-0 text-start text-base text-inherit no-underline [-webkit-tap-highlight-color:transparent] [touch-action:manipulation]';

/** 홈이 읽는 자료 하나의 상태. hasLoaded=false면 건수를 아직 모른다. */
export interface HomeReadState {
  hasLoaded: boolean;
  error: string | null;
  onRetry: () => void;
}

/** 읽지 못했거나 읽는 중인 자료 한 줄. 정상으로 읽었으면 그리지 않는다. */
function ReadStateLine({ name, read }: { name: string; read: HomeReadState }) {
  if (read.error === null && read.hasLoaded) return null;
  const failed = read.error !== null;
  return (
    <div className="mb-1.5 flex min-h-11 flex-row flex-nowrap items-center justify-between gap-2.5">
      <p
        className={`${TEXT} break-keep`}
        role={failed ? 'alert' : 'status'}
        style={{
          fontSize: 'var(--font-size-sm)',
          color: failed ? 'var(--color-danger)' : 'var(--color-text-secondary)',
        }}
      >
        {!failed
          ? `${name}을 확인하는 중이에요…`
          : read.hasLoaded
            ? `${name}을 확인하지 못했어요. 이전에 읽은 내용을 보여 줘요.`
            : `${name}을 확인하지 못했어요.`}
      </p>
      {failed && (
        <Button
          size="xs"
          variant="outline-gray"
          className="min-h-11 shrink-0"
          onClick={read.onRetry}
          aria-label={`${name} 다시 시도`}
        >
          다시 시도
        </Button>
      )}
    </div>
  );
}

/**
 * 홈 최상단 "오늘 할 일" 체크리스트.
 * 각 줄은 건수 > 0일 때만 렌더, 전부 0이면 완료 메시지(줄 계산은 today-tasks.ts).
 * 주문이나 회차, 운영 기록을 읽지 못했거나 읽는 중이면 그 사실을 보이고 "할 일 없음"이라고 말하지 않는다.
 * 시작 체크리스트를 모두 마쳤다고 확인하기 전에는 새 가게에 완료 메시지를 보이지 않는다.
 * 모든 항목은 홈이 이미 로드하는 데이터로 계산 — 신규 API 없음.
 * 상품 집계는 신뢰 가능할 때만 사용한다. 상품 조회 실패·로딩 중에는
 * 비활성 상품 0건으로 오인하지 않고 경고로 분리한다.
 */
export function TodayTasksCard({
  orders,
  ordersRead,
  rounds,
  roundsRead,
  issuesRead,
  products,
  productsError,
  productsTrustworthy,
  openIssueCount = 0,
  unreadableIssueCount = 0,
  startSetupIncomplete = false,
}: {
  orders: Order[];
  ordersRead: HomeReadState;
  rounds: readonly TaskRound[];
  roundsRead: HomeReadState;
  issuesRead: HomeReadState;
  products: Product[];
  productsError: string | null;
  productsTrustworthy: boolean;
  /** 가게 전체 열린 운영 기록 수(환불·결제·연락·사진 확인 필요). */
  openIssueCount?: number;
  /** 형식이 깨져 읽지 못한 열린 운영 기록 수 */
  unreadableIssueCount?: number;
  /** 시작 체크리스트(상품·회차·정산 계좌)를 모두 마쳤다고 확인하지 못했는지. 그동안 완료 문구를 보이지 않는다. */
  startSetupIncomplete?: boolean;
}) {
  const inactiveCount = productsTrustworthy ? products.filter((p) => !p.isActive).length : 0;
  const tasks = buildTodayTasks({
    orders,
    rounds,
    openIssueCount,
    unreadableIssueCount,
    inactiveCount,
  });
  const ordersKnown = ordersRead.hasLoaded && ordersRead.error === null;
  const issuesKnown = issuesRead.hasLoaded && issuesRead.error === null;
  const roundsKnown = roundsRead.hasLoaded && roundsRead.error === null;
  let emptyMessage: string | null = null;
  if (ordersKnown) {
    emptyMessage =
      roundsKnown && issuesKnown && productsTrustworthy && !startSetupIncomplete
        ? '오늘 할 일을 모두 마쳤어요'
        : '주문 할 일은 없습니다.';
  }

  const showProductWarning = !productsTrustworthy;

  return (
    <DashboardCard title="오늘 할 일">
      <ReadStateLine name="주문" read={ordersRead} />
      <ReadStateLine name="회차 목록" read={roundsRead} />
      <ReadStateLine name="운영 기록" read={issuesRead} />
      {showProductWarning && (
        <p
          className={TEXT}
          role={productsError ? 'alert' : 'status'}
          style={{
            fontSize: 'var(--font-size-sm)',
            color: 'var(--color-text-secondary)',
            marginBottom: tasks.length === 0 ? 0 : 8,
          }}
        >
          {productsError
            ? '상품 정보를 불러오지 못했습니다. 비활성 상품 점검을 건너뜁니다.'
            : '상품 상태 확인 중… 비활성 상품 점검을 잠시 건너뜁니다.'}
        </p>
      )}
      {tasks.length === 0 ? (
        emptyMessage && (
          <p
            className={TEXT}
            style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
          >
            {emptyMessage}
          </p>
        )
      ) : (
        <div className="flex flex-col items-stretch justify-start gap-0">
          {tasks.map((t, i) => (
            <Link
              key={t.key}
              href={t.href}
              className={UNSTYLED_BUTTON}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '10px 0',
                borderTop: i > 0 ? '1px solid var(--color-border)' : undefined,
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  backgroundColor: t.dot,
                  flexShrink: 0,
                }}
              />
              <p
                className={TEXT}
                style={{
                  flex: 1,
                  fontSize: 'var(--font-size-sm)',
                  color: 'var(--color-text)',
                  fontWeight: 'var(--fw-regular)',
                }}
              >
                {t.label}
                {t.detail && (
                  <span
                    className="block break-keep"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    {t.detail}
                  </span>
                )}
              </p>
              <ChevronRight size={16} color="var(--color-text-disabled)" />
            </Link>
          ))}
        </div>
      )}
    </DashboardCard>
  );
}
