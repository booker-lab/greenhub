'use client';

import { cn } from '@greenhub/ui/lib/utils';
import { signOut, useSession } from 'next-auth/react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppButton } from '@/components/app-button';
import { actionBar, card, screenTitle, sectionTitle, text } from '@/components/look';
import { useDeliveryOrder } from '@/hooks/useDeliveryOrder';
import { useRevalidateOnReturn } from '@/hooks/useRevalidateOnReturn';
import { isPreAssignmentOrder, preAssignmentNote } from '@/lib/address-parts';
import { apiRead } from '@/lib/api';
import { arrangeDeliveries } from '@/lib/delivery-order';
import {
  buildDriverListScope,
  shouldPreserveDriverListOnReadError,
  toDriverListReadError,
  toDriverListReadErrorKind,
} from '@/lib/driver-list-read';
import { usePendingPhotos } from '../board/[orderId]/photo/pending-photo-client';
import {
  ordersLeftPendingQueue,
  pendingPhotoUploadingOrderIds,
} from '../board/[orderId]/photo/pending-photo-policy';
import { buildOrderMapLink, pickNextDeliveryStop } from './_lib/map-navigation-link';
import {
  countHeldOrders,
  groupMapStops,
  isMapStop,
  mapStopAddressLine,
} from './_lib/map-stop-groups';

type Order = {
  id: string;
  status: string;
  deliveryMethod: string;
  buyerName?: string;
  address?: string;
  // 동·호수 없는 기본 주소. 지도 링크가 주소 검색에 쓴다(map-navigation-link).
  deliveryAddress?: { address?: string };
  hubName?: string;
  hubAddress?: string;
  // 요청한 기사 본인에게 배정된 주문인지. 이전 API 응답에는 없다(수거 대기 묶음 나누기에 쓴다).
  assignedToMe?: boolean;
  lat?: number;
  lng?: number;
};

/** 목록 대신 보이는 안내 카드(배송 목록과 같다). */
const messageCard = cn(
  card,
  'flex min-h-48 flex-col items-center justify-center gap-3 p-[18px] text-center [word-break:keep-all]',
);

function nearestNeighbor(orders: Order[]): Order[] {
  if (orders.length <= 1) return orders;
  const visited = new Set<string>();
  const result: Order[] = [];
  let current = orders[0];
  result.push(current);
  visited.add(current.id);

  while (result.length < orders.length) {
    let nearest: Order | null = null;
    let minDist = Infinity;
    for (const o of orders) {
      if (visited.has(o.id)) continue;
      if (!o.lat || !o.lng || !current.lat || !current.lng) {
        nearest = o;
        break;
      }
      const dist = Math.hypot(o.lat - current.lat, o.lng - current.lng);
      if (dist < minDist) {
        minDist = dist;
        nearest = o;
      }
    }
    if (!nearest) break;
    result.push(nearest);
    visited.add(nearest.id);
    current = nearest;
  }
  return result;
}

export default function MapPage() {
  const { data: session, status: sessionStatus } = useSession();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [hasSuccessfulRead, setHasSuccessfulRead] = useState(false);
  const requestIdRef = useRef(0);
  const hasSuccessfulReadRef = useRef(false);
  // user identity + role + access token scope가 바뀌면 이전 scope의
  // protected route를 새 fetch 완료 전에 동기적으로 제거한다.
  const listScopeRef = useRef<string | null>(null);

  // 카카오맵에 다녀오면 다시 읽는다. 그 사이 보류되거나 끝난 곳이 다음 배송지로 남지 않게 한다.
  useRevalidateOnReturn(() => setReloadKey((key) => key + 1));

  // 사진이 올라가 대기열에서 빠진 집은 끝난 곳인데 이 목록에는 아직 배송 중이다. 다시 읽을 때까지 기억해 다음 배송지로
  // 되돌리지 않는다(다른 탭이 올린 사진도 같다). 화면에 그리기 전에 정한다.
  const queued = usePendingPhotos(session?.user.id).entries;
  const queuedIdsRef = useRef<ReadonlySet<string>>(new Set());
  const [finishedIds, setFinishedIds] = useState<ReadonlySet<string>>(new Set());
  useLayoutEffect(() => {
    const left = ordersLeftPendingQueue(queuedIdsRef.current, queued);
    queuedIdsRef.current = pendingPhotoUploadingOrderIds(queued);
    if (left.length === 0) return;
    setFinishedIds((ids) => new Set([...ids, ...left]));
    setReloadKey((key) => key + 1);
  }, [queued]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey is an intentional manual-refresh trigger for the error-state retry button
  useEffect(() => {
    if (sessionStatus === 'loading') return;

    const token = session?.user.accessToken;
    if (!token) {
      // usable token 없음을 0건 성공으로 표시하지 않는다. 보호된 stale도 유지하지 않는다.
      // 다음 인증된 조회가 initial loading으로 시작하도록 성공 기억도 초기화한다.
      requestIdRef.current += 1;
      listScopeRef.current = '__no_token__';
      hasSuccessfulReadRef.current = false;
      setOrders([]);
      setHasSuccessfulRead(false);
      setAuthRequired(true);
      setError(null);
      setLoading(false);
      setRefreshing(false);
      return;
    }

    const nextScope = buildDriverListScope({
      userId: session?.user.id,
      role: session?.user.role,
      token,
    });
    if (listScopeRef.current !== nextScope) {
      // user/token scope 변경: 새 fetch 완료를 기다리지 않고 이전 scope의
      // protected route·성공 기록·error/freshness를 동기적으로 제거한다.
      // 진행 중이던 이전 scope read는 sequence 무효화로 덮어쓰기를 막는다.
      requestIdRef.current += 1;
      listScopeRef.current = nextScope;
      hasSuccessfulReadRef.current = false;
      setOrders([]);
      setHasSuccessfulRead(false);
      setError(null);
      setAuthRequired(false);
      setLoading(true);
      setRefreshing(false);
    }

    const controller = new AbortController();
    let active = true;
    // Abort에만 의존하지 않는 stale-wins 방어: 오래된 응답이 최신 요청을 덮지 못한다.
    requestIdRef.current += 1;
    const requestId = requestIdRef.current;
    const isCurrent = () => active && requestId === requestIdRef.current;
    // 성공한 0건도 성공한 조회다. 이전 성공이 있으면 기존 route를 유지하고 background로 갱신한다.
    const background = hasSuccessfulReadRef.current;
    if (background) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setAuthRequired(false);
    setError(null);

    apiRead('/driver/orders', token, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw toDriverListReadError(response.status);
        }
        const payload: unknown = await response.json();
        if (!Array.isArray(payload)) throw new Error('driver map orders response is not a list');
        return payload as Order[];
      })
      .then((driverOrders) => {
        if (!isCurrent()) return;
        // 지도 목록(배송 중·수거 대기)과 함께, 목록에서 빠지는 보류 주문 수를 세기 위해 보류도 둔다.
        setOrders(
          driverOrders.filter(
            (order) =>
              order.status === 'PREPARING' ||
              order.status === 'DELIVERING' ||
              order.status === 'DELIVERY_HELD',
          ),
        );
        setFinishedIds(new Set());
        hasSuccessfulReadRef.current = true;
        setHasSuccessfulRead(true);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (!isCurrent() || (cause instanceof DOMException && cause.name === 'AbortError')) return;
        const kind = toDriverListReadErrorKind(cause);
        if (kind === 'AUTH_ERROR') {
          // authority loss(401·403): 이전 protected route를 즉시 제거하고
          // auth-required로 전환한다. stale route 유지·stale navigation을 허용하지 않는다.
          hasSuccessfulReadRef.current = false;
          setOrders([]);
          setHasSuccessfulRead(false);
          setAuthRequired(true);
          setError(null);
          return;
        }
        if (shouldPreserveDriverListOnReadError(kind, hasSuccessfulReadRef.current)) {
          // refresh 실패는 마지막 정상 route를 지우지 않고 stale로 유지한다.
          // stale route를 최신 경로로 오인시키지 않도록 navigation은 fail-closed한다.
          setError('최신 경로를 불러오지 못했어요. 이전 경로를 보여드려요.');
        } else {
          setOrders([]);
          setError('배송 경로를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
        }
      })
      .finally(() => {
        if (!isCurrent()) return;
        setLoading(false);
        setRefreshing(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [session?.user.id, session?.user.role, session?.user.accessToken, sessionStatus, reloadKey]);

  // 보류 주문은 지도 목록에 올리지 않는다(배송 목록에서 다룬다). 머리에 수만 밝힌다.
  const stops = useMemo(() => orders.filter(isMapStop), [orders]);
  const heldCount = countHeldOrders(orders);
  // 목록이 최신일 때만 빠진 주문을 정한 순서에서 지운다(useDeliveryOrder).
  const listFresh = hasSuccessfulRead && !authRequired && error === null && !loading && !refreshing;
  const savedOrder = useDeliveryOrder(
    session?.user.id,
    listFresh
      ? orders.filter((order) => order.status === 'DELIVERING').map((order) => order.id)
      : null,
  );
  // 배송 중은 배송 목록과 같은 순서(기사가 정한 순서, 없으면 주소순)다. 수거 대기만 가까운 곳끼리 잇는다.
  // O(n²) 정렬이라 목록이 바뀔 때만 다시 계산한다.
  const sorted = useMemo(
    () => [
      ...arrangeDeliveries(
        stops.filter((order) => order.status === 'DELIVERING'),
        savedOrder,
      ),
      ...nearestNeighbor(stops.filter((order) => order.status === 'PREPARING')),
    ],
    [stops, savedOrder],
  );
  // 이미 찍어 사진이 올라가기를 기다리는 곳은 배송 목록과 같이 다음 배송지에서 빼고 따로 묶는다. 방금 올라간 곳도
  // 목록을 다시 읽을 때까지 그대로 둔다.
  const uploadingIds = new Set([...pendingPhotoUploadingOrderIds(queued), ...finishedIds]);
  // 상태로 묶어 보인다(배송 중 → 사진 올리는 중 → 수거 대기).
  const groups = groupMapStops(sorted, uploadingIds);
  // 주문에는 배송지 좌표가 없으므로 여러 곳 경유 길안내 대신
  // 다음 배송지 1곳만 연다. 유효 좌표가 없으면 주소 검색 링크로 연다.
  // 다음 배송지는 이미 수거해 배송 중인 내 주문에서만 고른다.
  const nextStop = pickNextDeliveryStop(sorted, uploadingIds);
  const nextStopLink = nextStop ? buildOrderMapLink(nextStop) : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100dvh' }}>
      <header className="px-[18px] pt-4 pb-3">
        <h1 className={screenTitle}>배송지 지도</h1>
        <p
          className={cn(text, 'mt-0.5')}
          style={{
            fontSize: 'var(--font-size-sm)',
            color: 'var(--driver-text-muted)',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {groups.length > 0
            ? groups.map((group) => `${group.label} ${group.orders.length}`).join(' · ')
            : `총 ${stops.length}건`}
        </p>
        {heldCount > 0 && (
          <p
            className={cn(text, 'mt-0.5')}
            style={{
              fontSize: 'var(--font-size-sm)',
              fontWeight: 'var(--fw-bold)',
              color: 'var(--color-danger)',
            }}
          >
            보류 {heldCount}곳은 배송 목록에서 확인해요.
          </p>
        )}
        {/* 지도는 없고 행의 ‘지도’ 링크가 카카오맵에서 주소를 찾는다. 첫 화면에 배송지가 더 보이게 짧게만 안내한다. */}
        <p
          className={cn(text, 'mt-2')}
          style={{
            fontSize: 'var(--font-size-sm)',
            color: 'var(--driver-text-muted)',
            wordBreak: 'keep-all',
          }}
        >
          배송지마다 ‘지도’를 누르면 카카오맵에서 그 주소를 보여 줘요.
        </p>
      </header>

      {/* 배송지 목록(상태 묶음) */}
      <main className="flex-1 px-3.5 pb-6">
        {loading ? (
          <div className={messageCard}>
            <p
              className={text}
              style={{ fontSize: 'var(--font-size-sm)', color: 'var(--driver-text-muted)' }}
            >
              배송 경로를 불러오고 있어요
            </p>
          </div>
        ) : authRequired ? (
          <div className={messageCard}>
            <p
              className={text}
              style={{ color: 'var(--color-danger)', fontWeight: 'var(--fw-bold)' }}
            >
              로그인이 끝났어요. 다시 로그인해 주세요.
            </p>
            {/* 같은 토큰으로 다시 조회하면 늘 같은 화면이므로 재조회 버튼 없이 로그인으로 보낸다(배송 목록와 같다). */}
            <AppButton onClick={() => void signOut({ redirectTo: '/login' })}>
              다시 로그인
            </AppButton>
          </div>
        ) : error && !hasSuccessfulRead ? (
          <div className={messageCard}>
            <p
              className={text}
              style={{ color: 'var(--color-danger)', fontWeight: 'var(--fw-bold)' }}
            >
              {error}
            </p>
            <AppButton tone="soft" onClick={() => setReloadKey((key) => key + 1)}>
              다시 시도
            </AppButton>
          </div>
        ) : sorted.length === 0 ? (
          <div className={messageCard}>
            <p
              className={text}
              style={{ fontSize: 'var(--font-size-sm)', color: 'var(--driver-text-muted)' }}
            >
              배송할 주문이 없어요
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {refreshing && (
              <p
                className={text}
                style={{ fontSize: 'var(--font-size-sm)', color: 'var(--driver-text-muted)' }}
              >
                최신 정보를 확인하고 있어요…
              </p>
            )}
            {error && (
              <div className="flex flex-col items-start gap-3 rounded-[var(--radius)] bg-(--color-danger-surface) p-[18px] text-(--driver-danger-ink) [word-break:keep-all]">
                <p
                  className={text}
                  style={{ fontSize: 'var(--font-size-sm)', fontWeight: 'var(--fw-bold)' }}
                >
                  {error} (이전 경로 표시 중)
                </p>
                <AppButton tone="soft" onClick={() => setReloadKey((key) => key + 1)}>
                  다시 시도
                </AppButton>
              </div>
            )}
            {groups.map((group) => (
              <section
                key={`${group.status}-${group.label}`}
                className="flex flex-col gap-3 not-first:mt-2"
                aria-label={group.label}
              >
                <h2 className={cn(sectionTitle, 'px-1')}>
                  {group.label}
                  <span className="ml-1.5" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {group.orders.length}
                  </span>
                </h2>
                {group.orders.map((order) => {
                  // 동·호수(상세 주소)를 앞에 쓴다. 거점은 거점 이름이 앞이다.
                  const addr = mapStopAddressLine(order);
                  // stale(error) 상태에서는 목록 행 지도 링크도 fail-closed로 숨긴다.
                  const mapLink = error ? null : buildOrderMapLink(order);
                  return (
                    <div
                      key={order.id}
                      className={cn(card, 'flex items-center gap-3 py-4 pr-3.5 pl-[18px]')}
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        {/* 주소는 찾아갈 곳이라 말줄임 없이 낱말 단위로 줄을 바꾼다. */}
                        <p
                          className={text}
                          style={{
                            fontSize: 'var(--font-size-md)',
                            fontWeight: 'var(--fw-bold)',
                            wordBreak: 'keep-all',
                            overflowWrap: 'anywhere',
                          }}
                        >
                          {addr}
                        </p>
                        <p
                          className={cn(text, 'truncate')}
                          style={{
                            fontSize: 'var(--font-size-sm)',
                            color: 'var(--driver-text-muted)',
                          }}
                        >
                          {/* 배정 전 주문은 받는 분 이름 대신 공개 시점을 쓴다(2026-12-02 사용자 결정). */}
                          {isPreAssignmentOrder(order)
                            ? preAssignmentNote(order)
                            : order.buyerName || '–'}
                        </p>
                      </div>
                      {mapLink && (
                        // 전화·길 찾기와 같은 연초록 면, 누르는 높이 48px.
                        <a
                          href={mapLink.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`${addr} 카카오맵에서 열기`}
                          className="inline-flex min-h-12 min-w-16 shrink-0 items-center justify-center rounded-[14px] px-4 no-underline focus-visible:outline-2 focus-visible:outline-offset-2"
                          style={{
                            backgroundColor: 'var(--driver-soft)',
                            color: 'var(--driver-soft-ink)',
                            fontSize: 'var(--font-size-md)',
                            fontWeight: 'var(--fw-bold)',
                          }}
                        >
                          지도
                        </a>
                      )}
                    </div>
                  );
                })}
              </section>
            ))}
          </div>
        )}
      </main>

      {/* 다음 배송지 길안내 버튼: error/stale에서는 fail-closed로 비활성화한다 */}
      {sorted.length > 0 && !loading && !authRequired && !error && hasSuccessfulRead && (
        <div className={actionBar}>
          {nextStopLink ? (
            <AppButton
              href={nextStopLink.href}
              target="_blank"
              rel="noopener noreferrer"
              fullWidth
              size="xl"
            >
              다음 배송지 카카오맵에서 열기
            </AppButton>
          ) : (
            <div className="flex flex-col gap-2.5">
              <AppButton fullWidth size="xl" tone="gray" disabled>
                다음 배송지 카카오맵에서 열기
              </AppButton>
              {nextStop ? (
                <p
                  className={text}
                  style={{
                    fontSize: 'var(--font-size-sm)',
                    color: 'var(--color-danger)',
                    textAlign: 'center',
                    wordBreak: 'keep-all',
                  }}
                >
                  다음 배송지 주소가 없어 지도를 열 수 없어요. 목록에서 주소를 확인해 주세요.
                </p>
              ) : (
                <p
                  className={text}
                  style={{
                    fontSize: 'var(--font-size-sm)',
                    color: 'var(--driver-text-muted)',
                    textAlign: 'center',
                    wordBreak: 'keep-all',
                  }}
                >
                  {stops.some((order) => uploadingIds.has(order.id))
                    ? '남은 배송지가 없어요. 찍은 사진을 올리고 있어요.'
                    : '아직 배송 중인 주문이 없어요. 수거하고 배송을 시작하면 열 수 있어요.'}
                </p>
              )}
            </div>
          )}
        </div>
      )}
      {sorted.length > 0 && error && hasSuccessfulRead && (
        <div className={actionBar}>
          <div className="flex flex-col gap-2.5">
            <AppButton fullWidth size="xl" tone="gray" disabled>
              다음 배송지 카카오맵에서 열기
            </AppButton>
            <p
              className={text}
              style={{
                fontSize: 'var(--font-size-sm)',
                color: 'var(--color-danger)',
                textAlign: 'center',
                wordBreak: 'keep-all',
              }}
            >
              최신 배송지를 확인하지 못해 지도를 열 수 없어요. 다시 시도한 뒤 최신 목록에서 열어
              주세요.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
