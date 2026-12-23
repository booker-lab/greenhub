'use client';

import type { SaleRound } from '@greenhub/shared';
import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { useMemo } from 'react';
import {
  BulkPrepareConfirm,
  BulkPrepareResult,
  bulkPrepareLabel,
} from '@/components/RoundBulkPrepare';
import { useOrders } from '@/hooks/useOrders';
import { useRoundBulkPrepare } from '@/hooks/useRoundBulkPrepare';
import {
  buildRoundOrderStats,
  canBulkPrepare,
  countRoundOrders,
  filterRoundOrders,
  hasOrdersHiddenFromDriver,
} from '@/lib/round-orders';
import { Button } from '../../../components/Button';

// ① 외형 유지(UI 교체 P4): Mantine Paper(lg·xs·md)·Stack(sm 12px)·Group·SimpleGrid(4칸·10px)·UnstyledButton·
// Text·Alert·Button과 같은 값을 Tailwind와 @greenhub/ui로 그린다.
const TEXT = 'm-0 p-0 text-base font-normal';
const UNSTYLED_BUTTON =
  'cursor-pointer appearance-none border-0 bg-transparent p-0 text-start text-base text-inherit no-underline [-webkit-tap-highlight-color:transparent] [touch-action:manipulation]';

// 회차 상세 "이 회차 주문": 상태별 건수(누르면 그 주문 목록), 결제 완료 주문 한꺼번에 준비 시작,
// 마감 뒤에도 준비 시작 전 주문이 남으면 기사 화면에 안 보인다는 경고.
// 문구에 회차 상태 이름("판매 중"·"주문 마감"·"배송 완료")이나 "배송 보류"를 쓰지 않는다
// (회차 상세 E2E가 그 글자를 한 곳에서만 찾는다).
export function RoundOrdersSection({ round }: { round: Pick<SaleRound, 'id' | 'status'> }) {
  const { data: session } = useSession();
  const storeId = session?.user.storeId ?? null;
  const accessToken = session?.user.accessToken ?? null;
  // 이 회차의 주문만 받는다(가게 전체 주문 이력을 받지 않는다).
  const { orders, loading, error, refresh } = useOrders(storeId, { roundId: round.id });

  const roundOrders = useMemo(() => filterRoundOrders(orders, round.id), [orders, round.id]);
  const counts = useMemo(() => countRoundOrders(roundOrders), [roundOrders]);
  const stats = useMemo(() => buildRoundOrderStats(counts, round.id), [counts, round.id]);
  const bulk = useRoundBulkPrepare({ storeId, accessToken, roundOrders, onDone: refresh });
  const targetCount = bulk.targets.length;
  const showBulkButton = canBulkPrepare(round.status, targetCount);

  return (
    <div className="block rounded-[16px] bg-card p-4">
      <div className="flex flex-col items-stretch justify-start gap-3">
        <div className="flex flex-row flex-wrap items-baseline justify-between gap-4">
          <p
            className={TEXT}
            style={{ fontSize: 'var(--font-size-md)', fontWeight: 'var(--fw-bold)' }}
          >
            이 회차 주문
          </p>
          {!loading && (
            <p
              className={TEXT}
              style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
            >
              총 {counts.total.toLocaleString()}건
            </p>
          )}
        </div>

        {loading && orders.length === 0 ? (
          <p
            className={TEXT}
            style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
          >
            주문을 불러오는 중…
          </p>
        ) : error && orders.length === 0 ? (
          <div className="flex flex-row flex-nowrap items-center justify-between gap-2.5">
            <p
              className={TEXT}
              style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-danger)' }}
            >
              주문을 불러오지 못했어요.
            </p>
            <Button size="xs" variant="light" onClick={refresh}>
              다시 불러오기
            </Button>
          </div>
        ) : (
          <>
            {error && (
              <p
                className={TEXT}
                style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-danger)' }}
              >
                최신 주문을 불러오지 못해 이전 건수를 보여 줘요.
              </p>
            )}
            {counts.total === 0 ? (
              <p
                className={TEXT}
                style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
              >
                아직 이 회차 주문이 없어요.
              </p>
            ) : (
              <div className="grid grid-cols-4 gap-2.5">
                {stats.map((stat) => (
                  <Link
                    key={stat.key}
                    href={stat.href}
                    className={UNSTYLED_BUTTON}
                    aria-label={`${stat.label} ${stat.count.toLocaleString()}건 주문 보기`}
                    style={{
                      display: 'block',
                      padding: '8px 10px',
                      borderRadius: 'var(--radius-tag)',
                      background: 'var(--color-surface-muted)',
                    }}
                  >
                    <p
                      className={TEXT}
                      style={{
                        fontSize: 'var(--font-size-xs)',
                        fontWeight: 'var(--fw-bold)',
                        color: 'var(--color-text-secondary)',
                      }}
                    >
                      {stat.label}
                    </p>
                    <p
                      className={TEXT}
                      style={{
                        marginTop: 2,
                        fontSize: 'var(--font-size-lg)',
                        fontWeight: 'var(--fw-extrabold)',
                        fontVariantNumeric: 'tabular-nums',
                        // 0은 회색으로 물러난다(design-direction §3.5).
                        color:
                          stat.count === 0 ? 'var(--color-text-secondary)' : 'var(--color-text)',
                      }}
                    >
                      {stat.count.toLocaleString()}건
                    </p>
                  </Link>
                ))}
              </div>
            )}

            {hasOrdersHiddenFromDriver(round.status, targetCount) && (
              <Alert variant="destructive" role="alert">
                <AlertTitle>기사 화면에 아직 안 보여요</AlertTitle>
                <AlertDescription>
                  결제 완료 {targetCount.toLocaleString()}건이 아직 준비 시작 전이에요. 준비 시작을
                  해야 기사 화면에 나와요.
                </AlertDescription>
              </Alert>
            )}

            {showBulkButton && (
              <div>
                <Button
                  className="h-11 w-full"
                  onClick={bulk.openConfirm}
                  disabled={bulk.running || !storeId}
                >
                  {bulkPrepareLabel(bulk)}
                </Button>
                <p
                  className={TEXT}
                  style={{
                    marginTop: 6,
                    fontSize: 'var(--font-size-sm)',
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  경매로 사서 포장을 마친 뒤 눌러 주세요.
                </p>
              </div>
            )}
          </>
        )}

        <BulkPrepareResult bulk={bulk} />
      </div>

      <BulkPrepareConfirm bulk={bulk} />
    </div>
  );
}
