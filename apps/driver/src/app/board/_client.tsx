'use client';

import { apiPathSegment } from '@greenhub/shared';
import { cn } from '@greenhub/ui/lib/utils';
import { useSearchParams } from 'next/navigation';
import { signOut, useSession } from 'next-auth/react';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppButton } from '@/components/app-button';
import { text } from '@/components/look';
import OrderCard, { type DriverListOrder, type OrderRowSelection } from '@/components/OrderCard';
import { PendingPhotoBadge, PendingPhotoBadgeProvider } from '@/components/pending-photo-notice';
import { apiFetch, apiRead } from '@/lib/api';
import { groupDeliveringOrders, takeDeliveringFirstScreen } from '@/lib/delivering-groups';
import { isSameSeoulDay } from '@/lib/delivery-day';
import {
  buildDriverListScope,
  shouldPreserveDriverListOnReadError,
  toDriverListReadError,
  toDriverListReadErrorKind,
} from '@/lib/driver-list-read';
import { readDriverSummaryCompletedToday } from '@/lib/driver-summary';
import { groupPreparingOrders, takePreparingFirstScreen } from '@/lib/preparing-groups';
import { BatchPickupConfirmDialog } from './_components/BatchPickupConfirmDialog';
import {
  BATCH_PICKUP_TARGET_STATUS,
  type BatchPickupFailure,
  type BatchPickupSummary,
  batchPickupBlockLabel,
  batchPickupBlockReason,
  buildBatchPickupConfirmContent,
  buildBatchPickupFailures,
  buildBatchPickupSummaryText,
  defaultBatchPickupSelection,
  groupBatchPickupByDay,
  isBatchPickupSelectable,
  runBatchPickup,
  summarizeBatchPickup,
} from './_lib/batch-pickup';
import {
  AppLink,
  InsideListProvider,
  OpenOrderProvider,
  pushInPlace,
  replaceInPlace,
  useAppRouter,
  useInPlaceParams,
  useOpenOrderClick,
} from './_lib/in-place-navigation';
import { openOrderHref, readOpenOrderId } from './_lib/in-place-path';
import { OrderDetail } from './[orderId]/order-detail';
import {
  dismissPendingPhoto,
  failStalePendingPhoto,
  runAllPendingPhotosNow,
  subscribePendingPhotoCompleted,
  usePendingPhotos,
} from './[orderId]/photo/pending-photo-client';
import {
  PENDING_PHOTO_MESSAGES,
  type PendingPhotoBadgeKind,
  type PendingPhotoSummary,
  pendingPhotoBadgeKind,
  pendingPhotoBannerTitle,
  pendingPhotoStaleOrderIds,
  pendingPhotoStatusMessage,
  pendingPhotoUploadingOrderIds,
} from './[orderId]/photo/pending-photo-policy';

/** 한 번에 수거 고르기 행 상태. null이면 고르기 모드가 아니다. */
type BatchSelection = {
  selectedIds: ReadonlySet<string>;
  disabled: boolean;
  /** 주문들을 함께 고르거나 푼다. */
  onChange: (orderIds: readonly string[], checked: boolean) => void;
  /** 사진 업로드 대기열에 항목이 있는 주문 ID. 이 주문은 고를 수 없다. */
  pendingPhotoOrderIds: ReadonlySet<string>;
};

/** 한 번에 수거 결과: 곳 수 요약과 시작하지 못한 주문. */
type BatchReport = { summary: BatchPickupSummary; failures: BatchPickupFailure[] };

/** 복귀 재조회 묶음 간격. focus·visibilitychange가 이 간격 안에 겹치면 목록을 한 번만 다시 조회한다. */
const REVALIDATE_COALESCE_MS = 1_500;

export default function BoardClient() {
  const searchParams = useSearchParams();
  const router = useAppRouter();
  const { data: session, status: sessionStatus } = useSession();
  const tab = searchParams.get('tab') ?? 'preparing';
  // 앱 안에서 연 주문 상세·촬영 화면(주소로 안다). 이 화면은 떠 있는 채로 목록 대신 상세를 그린다.
  const openOrderId = readOpenOrderId(useInPlaceParams());

  const [preparing, setPreparing] = useState<DriverListOrder[]>([]);
  const [delivering, setDelivering] = useState<DriverListOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [hasSuccessfulRead, setHasSuccessfulRead] = useState(false);
  const requestIdRef = useRef(0);
  const hasSuccessfulReadRef = useRef(false);
  // user identity + role scope가 바뀌면 이전 scope의
  // protected rows를 새 fetch 완료 전에 동기적으로 제거한다.
  const listScopeRef = useRef<string | null>(null);
  // 오늘 완료 수(GET /driver/summary). 조회 실패·필드 없음이면 null이고 진행 줄의 그 부분만 숨긴다.
  const [completedToday, setCompletedToday] = useState<number | null>(null);

  // 한 번에 수거: 고르기 모드·고른 주문·확인 창·실행 중·결과 요약.
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [batchConfirmOpen, setBatchConfirmOpen] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [batchReport, setBatchReport] = useState<BatchReport | null>(null);
  // 실행 권한은 React state가 아니라 ref다. 같은 프레임의 두 번 누름도 두 번째 실행을 막는다.
  const batchInFlightRef = useRef(false);
  // 실행 세대. 화면 이탈·scope 전환·인증 상실이 올리면 이전 실행은 남은 요청을 보내지 않고 화면에 쓰지 않는다.
  const batchSeqRef = useRef(0);
  const mountedRef = useRef(false);
  // 렌더 중 동기 갱신되는 live scope: 실행 중 세션이 바뀌면 effect 실행 전에도 남은 요청을 멈춘다.
  const liveListScopeRef = useRef<string | null>(null);
  liveListScopeRef.current = session?.user.accessToken
    ? buildDriverListScope({
        userId: session.user.id,
        role: session.user.role,
        token: session.user.accessToken,
      })
    : '__no_token__';

  // 한 번에 수거를 보내는 동안 토큰이 갱신되면 남은 주문은 새 토큰으로 보낸다.
  const liveTokenRef = useRef<string | null>(null);
  liveTokenRef.current = session?.user.accessToken ?? null;

  // 화면을 떠나면 진행 중인 한 번에 수거의 남은 요청을 보내지 않는다.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      batchSeqRef.current += 1;
    };
  }, []);

  // 한 번에 수거 상태를 모두 버린다. 진행 중 실행은 세대가 바뀌어 남은 요청을 보내지 않는다.
  const resetBatch = () => {
    batchSeqRef.current += 1;
    batchInFlightRef.current = false;
    setBatchMode(false);
    setSelectedIds(new Set());
    setBatchConfirmOpen(false);
    setBatchRunning(false);
    setBatchProgress(null);
    setBatchReport(null);
  };

  // focus 복귀·visibility 복귀 시 새 read를 수행한다. listener 누적 방지를 위해 cleanup한다.
  // 앱 복귀 한 번에 focus와 visibilitychange가 함께 오므로 짧은 간격 안의 중복은 한 번으로 묶는다.
  useEffect(() => {
    let lastRevalidateAt = Number.NEGATIVE_INFINITY;
    const revalidate = () => {
      const now = Date.now();
      if (now - lastRevalidateAt < REVALIDATE_COALESCE_MS) return;
      lastRevalidateAt = now;
      setReloadKey((key) => key + 1);
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') revalidate();
    };
    window.addEventListener('focus', revalidate);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', revalidate);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // 목록에서 주문을 연다. 목록과 받아 둔 주문은 그대로 두므로 신호가 없어도 열리고 돌아온다.
  const listScrollRef = useRef(0);
  const openOrder = (orderId: string) => {
    listScrollRef.current = window.scrollY;
    pushInPlace(openOrderHref(window.location.href, orderId));
  };
  // 열면 상세 맨 위부터, 닫으면 보던 자리에서 목록을 다시 읽는다(실패하면 받아 둔 목록이 남는다).
  const wasOrderOpenRef = useRef(false);
  useLayoutEffect(() => {
    if (openOrderId !== null) {
      wasOrderOpenRef.current = true;
      window.scrollTo(0, 0);
    } else if (wasOrderOpenRef.current) {
      wasOrderOpenRef.current = false;
      window.scrollTo(0, listScrollRef.current);
      setReloadKey((key) => key + 1);
    }
  }, [openOrderId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey is an intentional manual-refresh trigger for the error-state retry button
  useEffect(() => {
    if (sessionStatus === 'loading') return;

    const token = session?.user.accessToken;
    if (!token) {
      // usable token 없음을 0건 성공으로 표시하지 않는다. 보호된 stale도 유지하지 않는다.
      // stale-empty가 auth 이후 initial failure로 오분류되지 않도록 성공 기록도 초기화한다.
      requestIdRef.current += 1;
      listScopeRef.current = '__no_token__';
      hasSuccessfulReadRef.current = false;
      setHasSuccessfulRead(false);
      setPreparing([]);
      setDelivering([]);
      setCompletedToday(null);
      resetBatch();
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
      // user/role scope 변경: 새 fetch 완료를 기다리지 않고 이전 scope의
      // protected rows·성공 기록·error/freshness를 동기적으로 제거한다.
      // 진행 중이던 이전 scope read는 sequence 무효화로 덮어쓰기를 막는다.
      requestIdRef.current += 1;
      listScopeRef.current = nextScope;
      hasSuccessfulReadRef.current = false;
      setHasSuccessfulRead(false);
      setPreparing([]);
      setDelivering([]);
      setCompletedToday(null);
      // 이전 scope에서 고른 주문·진행 중 한 번에 수거도 새 scope로 넘기지 않는다.
      resetBatch();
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
    // 성공한 0건도 성공한 조회다. 이전 성공이 있으면 기존 list를 유지하고 background로 갱신한다.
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
        if (!response.ok) throw toDriverListReadError(response.status);
        const payload: unknown = await response.json();
        if (!Array.isArray(payload)) throw new Error('driver orders response is not a list');
        return payload as DriverListOrder[];
      })
      .then((orders) => {
        if (!isCurrent()) return;
        setPreparing(orders.filter((order) => order.status === 'PREPARING'));
        setDelivering(
          orders.filter(
            (order) => order.status === 'DELIVERING' || order.status === 'DELIVERY_HELD',
          ),
        );
        hasSuccessfulReadRef.current = true;
        setHasSuccessfulRead(true);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (!isCurrent() || (cause instanceof DOMException && cause.name === 'AbortError')) return;
        const kind = toDriverListReadErrorKind(cause);
        if (kind === 'AUTH_ERROR') {
          // authority loss(401·403): 이전 protected rows를 즉시 제거하고
          // auth-required로 전환한다. 일반 retry loop가 권한 복구 없이
          // stale data를 유지하지 않는다.
          hasSuccessfulReadRef.current = false;
          setHasSuccessfulRead(false);
          setPreparing([]);
          setDelivering([]);
          setCompletedToday(null);
          resetBatch();
          setAuthRequired(true);
          setError(null);
          return;
        }
        if (shouldPreserveDriverListOnReadError(kind, hasSuccessfulReadRef.current)) {
          // refresh 실패는 마지막 정상 데이터를 지우지 않고 stale로 유지한다.
          setError('최신 주문을 불러오지 못했어요. 기존 목록을 보여드려요.');
        } else {
          setPreparing([]);
          setDelivering([]);
          setError('주문을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
        }
      })
      .finally(() => {
        if (!isCurrent()) return;
        setLoading(false);
        setRefreshing(false);
      });

    // 오늘 완료 수: 목록과 같은 조회 경로·scope 가드·재조회 시점이다. 실패하거나 필드가 없으면 그 부분만 숨긴다.
    apiRead('/driver/summary', token, { signal: controller.signal })
      .then(async (response) =>
        response.ok ? readDriverSummaryCompletedToday(await response.json()) : null,
      )
      .catch(() => null)
      .then((value) => {
        if (!isCurrent()) return;
        setCompletedToday(value);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [session?.user.id, session?.user.role, session?.user.accessToken, sessionStatus, reloadKey]);

  const orders = tab === 'preparing' ? preparing : delivering;
  const retry = () => setReloadKey((key) => key + 1);

  // 사진 업로드 대기열(Y3): 배송 중 행에는 배지, 목록에 배송 중으로 없는 주문의 사진은 위쪽 안내로 보인다.
  // 목록을 읽지 못했으면(오프라인 등) 모든 사진을 안내에 보인다. 읽는 중에는 보이지 않는다.
  const pendingPhotos = usePendingPhotos(session?.user.id);
  const pendingNow = Date.now();
  const deliveringIds = new Set(
    delivering.filter((order) => order.status === 'DELIVERING').map((order) => order.id),
  );
  const pendingBadges = new Map<string, PendingPhotoBadgeKind>();
  const pendingUnlisted: PendingPhotoSummary[] = [];
  for (const entry of pendingPhotos.entries) {
    if (hasSuccessfulRead && deliveringIds.has(entry.orderId)) {
      pendingBadges.set(entry.orderId, pendingPhotoBadgeKind(entry, pendingNow));
    } else {
      pendingUnlisted.push(entry);
    }
  }
  // 이미 찍어 사진이 올라가기를 기다리는 주문은 다녀온 곳이라 "다음 배송지"에서 빼고 따로 묶는다(지도 탭도 같다).
  const uploadingIds = pendingPhotoUploadingOrderIds(pendingPhotos.entries);
  const pendingBannerVisible = !loading && !authRequired && pendingUnlisted.length > 0;

  // 대기열이 사진을 올려 완료로 수렴하면 목록을 다시 읽는다(그 주문은 배송 중에서 빠진다).
  useEffect(() => subscribePendingPhotoCompleted(() => setReloadKey((key) => key + 1)), []);

  // 목록이 대기 사진의 주문을 보류·수거 대기로 보이면 실행기가 그 주문을 서버에서 다시 읽어, 정말 그러면 예전 사진을
  // 멈춘다(사진 바이트 삭제). 상세를 앱 안에서 연 동안 뒤에 남은 목록은 사진을 찍기 전에 읽은 것일 수 있다.
  // 다시 배송 중이 되어도 그 사진이 새 배송을 완료하지 않게 한다. 보내는 중이면 실행기가 건드리지 않는다.
  const staleListSettled =
    hasSuccessfulRead && !authRequired && error === null && !loading && !refreshing;
  const staleUserId = session?.user.id;
  const staleOrderKey = staleListSettled
    ? pendingPhotoStaleOrderIds(pendingPhotos.entries, [...preparing, ...delivering]).join(',')
    : '';
  useEffect(() => {
    if (!staleUserId || staleOrderKey.length === 0) return;
    for (const orderId of staleOrderKey.split(','))
      void failStalePendingPhoto(staleUserId, orderId);
  }, [staleUserId, staleOrderKey]);
  // 한 번에 수거에서 뺄 주문: 이 주문의 사진이 대기열에 있다(올리는 중·멈춤 확인 전 모두).
  const pendingPhotoOrderIds: ReadonlySet<string> = new Set(
    pendingPhotos.entries.map((entry) => entry.orderId),
  );
  const showProgress = hasSuccessfulRead && !authRequired;

  // 한 번에 수거: 내 수거와 맡을 수 있는 주문 중 회차 직배송이고 배송 시작이 허용되고 storeId가 있는 주문만 고를 수 있다.
  // 목록이 최신이 아니면(조회 실패로 이전 목록 표시 중·다시 읽는 중) 보내지 않는다(상세 commandsAllowed와 같은 fail-closed).
  const batchCandidates = preparing.filter((order) =>
    isBatchPickupSelectable(order, { pendingPhotoOrderIds }),
  );
  const selectedOrders = batchCandidates.filter((order) => selectedIds.has(order.id));
  const batchListFresh =
    hasSuccessfulRead && !authRequired && error === null && !loading && !refreshing;
  const batchEntryVisible =
    tab === 'preparing' && !batchMode && batchCandidates.length >= 2 && batchListFresh;
  // 보내는 중에는 배송 중 탭으로 옮겨도 진행 수와 안내를 계속 보인다.
  const batchBarVisible = batchMode && !authRequired && (tab === 'preparing' || batchRunning);
  const hasOtherDayCandidate = batchCandidates.some(
    (order) => !isSameSeoulDay(order.deliveryDate, new Date()),
  );
  const batchConfirmVisible =
    batchConfirmOpen && batchMode && selectedOrders.length > 0 && batchListFresh && !batchRunning;
  // 조회로 고른 주문이 빠지거나 목록 신뢰도가 떨어지면 창을 닫고 버린다(다시 조건이 맞아도 저절로 뜨지 않게).
  if (batchConfirmOpen && !batchConfirmVisible) setBatchConfirmOpen(false);
  const batchConfirmContent = batchConfirmVisible
    ? buildBatchPickupConfirmContent(selectedOrders, new Date())
    : null;
  // 한 번에 시작한 뒤에는 방금 배정된 주소를 모두 보여 "더 보기"를 누르지 않게 한다.
  const showAllDelivering = tab === 'delivering' && (batchReport?.summary.started ?? 0) > 0;
  const batchSelection: BatchSelection | null =
    batchMode && tab === 'preparing'
      ? {
          selectedIds,
          disabled: batchRunning,
          pendingPhotoOrderIds,
          onChange: (orderIds, checked) =>
            setSelectedIds((current) => {
              const next = new Set(current);
              for (const orderId of orderIds) {
                if (checked) next.add(orderId);
                else next.delete(orderId);
              }
              return next;
            }),
        }
      : null;

  async function startBatchPickup(targets: DriverListOrder[]) {
    // 실행 중이면 두 번째 실행을 시작하지 않는다(ref 가드).
    if (batchInFlightRef.current) return;
    const token = session?.user.accessToken;
    if (!token || targets.length === 0 || !batchListFresh) return;
    batchSeqRef.current += 1;
    const seq = batchSeqRef.current;
    const startScope = liveListScopeRef.current;
    // 화면을 떠났거나 세션 scope가 바뀌었거나 더 새 실행·초기화가 있으면 남은 요청을 보내지 않고 화면에 쓰지 않는다.
    const batchStillCurrent = () =>
      mountedRef.current && seq === batchSeqRef.current && liveListScopeRef.current === startScope;
    batchInFlightRef.current = true;
    setBatchConfirmOpen(false);
    setBatchReport(null);
    setBatchRunning(true);
    setBatchProgress({ done: 0, total: targets.length });
    try {
      // 주문마다 기존 상태 변경을 하나씩 차례로 보낸다. 같은 요청은 자동으로 다시 보내지 않는다.
      const run = await runBatchPickup({
        orders: targets,
        isCurrent: batchStillCurrent,
        send: (order) =>
          apiFetch(
            `/stores/${apiPathSegment(order.storeId)}/orders/${apiPathSegment(order.id)}/status`,
            liveTokenRef.current ?? token,
            { method: 'PATCH', body: JSON.stringify({ status: BATCH_PICKUP_TARGET_STATUS }) },
          ),
        onProgress: (done) => {
          if (batchStillCurrent()) setBatchProgress({ done, total: targets.length });
        },
      });
      if (!batchStillCurrent()) return;
      if (run.stoppedBy === 'AUTH_LOST') {
        // 인증 상실: 남은 주문은 보내지 않았다. 목록 조회의 401·403과 같이 보호 목록을 지우고 인증 오류 화면으로 간다.
        // 진행 중인 목록 조회가 지운 목록을 다시 채우지 않도록 조회 순번도 무효화한다.
        requestIdRef.current += 1;
        hasSuccessfulReadRef.current = false;
        setHasSuccessfulRead(false);
        setPreparing([]);
        setDelivering([]);
        setCompletedToday(null);
        setBatchMode(false);
        setSelectedIds(new Set());
        setAuthRequired(true);
        setError(null);
        setLoading(false);
        setRefreshing(false);
        return;
      }
      const summary = summarizeBatchPickup(run.results);
      setBatchReport({ summary, failures: buildBatchPickupFailures(targets, run.results) });
      setBatchMode(false);
      setSelectedIds(new Set());
      // 시작한 주문이 있으면 이제 볼 곳은 배송 중 탭이다. 결과 요약은 탭과 관계없이 목록 위에 보인다.
      if (summary.started > 0) replaceInPlace('/board?tab=delivering');
      // 결과는 목록을 다시 읽어 확인한다(시작한 주문은 배송 중 탭으로 옮겨 간다).
      retry();
    } finally {
      if (seq === batchSeqRef.current) {
        batchInFlightRef.current = false;
        setBatchRunning(false);
        setBatchProgress(null);
      }
    }
  }

  if (openOrderId !== null) {
    return (
      <InsideListProvider value={true}>
        <OrderDetail
          key={openOrderId}
          orderId={openOrderId}
          listOrder={[...preparing, ...delivering].find((order) => order.id === openOrderId)}
        />
      </InsideListProvider>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100dvh' }}>
      {/* 머리: 로고 + 제목 한 줄, 배송지 점 띠와 진행 한 줄, 탭(design-direction.md §6). 틀은 흰 바탕·검정 글자다.
          목록은 날짜·회차와 관계없이 기사에게 보이는 주문을 모두 보여 주므로 제목에 오늘 날짜를 쓰지 않고,
          오늘이 아닌 회차 주문은 행에 배송일을 쓴다(OrderCard). */}
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 10,
          backgroundColor: 'var(--color-bg)',
          padding: '12px 16px 0',
        }}
      >
        <div className="flex min-h-11 items-center gap-3">
          <span
            aria-hidden="true"
            style={{
              fontFamily: 'var(--font-brand)',
              fontWeight: 'var(--fw-extrabold)',
              fontSize: 'var(--font-size-lg)',
              color: 'var(--color-primary-dark)',
              lineHeight: 1,
            }}
          >
            Green Love
          </span>
          <h1
            className="m-0"
            style={{
              fontSize: 'var(--font-size-md)',
              fontWeight: 'var(--fw-bold)',
              color: 'var(--color-text)',
              lineHeight: 1.4,
            }}
          >
            배송 목록
          </h1>
        </div>
        {showProgress && (
          <DeliveryProgress
            preparing={preparing}
            delivering={delivering}
            uploadingIds={uploadingIds}
            completedToday={completedToday}
          />
        )}

        {/* 탭: 선택 표시는 색 없이 검정 3px 밑줄과 굵은 검정 글자다. */}
        <div className="mt-2 flex">
          {[
            { key: 'preparing', label: '수거 대기', count: preparing.length },
            { key: 'delivering', label: '배송 중', count: delivering.length },
          ].map(({ key, label, count }) => (
            <button
              type="button"
              key={key}
              aria-pressed={tab === key}
              className="flex min-h-12 flex-1 cursor-pointer appearance-none items-center justify-center border-0 bg-transparent p-0 text-inherit no-underline"
              // 두 탭의 목록은 이미 받아 두었으므로 주소만 바꾼다. 신호가 없어도 바뀐다.
              onClick={() => replaceInPlace(`/board?tab=${key}`)}
              style={{
                fontSize: 'var(--font-size-md)',
                fontWeight: tab === key ? 'var(--fw-bold)' : 'var(--fw-regular)',
                borderBottom: `3px solid ${tab === key ? 'var(--color-text)' : 'transparent'}`,
                color: tab === key ? 'var(--color-text)' : 'var(--driver-text-muted)',
              }}
            >
              {label}
              {count > 0 && (
                <span className="ml-1.5" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {count}
                </span>
              )}
            </button>
          ))}
        </div>
      </header>

      {/* 주문 목록 */}
      <OpenOrderProvider value={openOrder}>
      <PendingPhotoBadgeProvider value={pendingBadges}>
        <main style={{ flex: 1, padding: '16px' }}>
          {pendingBannerVisible && session?.user.id && (
            <PendingPhotoBanner entries={pendingUnlisted} now={pendingNow} />
          )}
          {batchReport && !authRequired && (
            <BatchSummaryPanel report={batchReport} onClose={() => setBatchReport(null)} />
          )}
          {/* 고르기 모드 안내와 취소는 목록 상태(이전 목록 표시 중·빈 목록 포함)와 관계없이 늘 보여 모드에 갇히지 않게 한다. */}
          {batchBarVisible && (
            <div className="mb-3 flex items-center justify-between gap-3">
              <p className={text} style={messageStyle}>
                배송을 시작할 주문을 골라 주세요.
                {hasOtherDayCandidate && ' 오늘 배송이 아닌 주문은 골라 두지 않았어요.'}
              </p>
              <TextButton
                disabled={batchRunning}
                onClick={() => {
                  setBatchMode(false);
                  setSelectedIds(new Set());
                  setBatchConfirmOpen(false);
                }}
              >
                고르기 취소
              </TextButton>
            </div>
          )}
          {loading ? (
            <BoardMessage>주문을 불러오고 있어요</BoardMessage>
          ) : authRequired ? (
            <BoardMessage tone="danger" message="로그인이 끝났어요. 다시 로그인해 주세요.">
              {/* 인증 오류는 같은 토큰으로 재조회해도 반복되므로 재조회 버튼 없이 세션을 정리하고 로그인으로 보낸다. */}
              <AppButton onClick={() => void signOut({ redirectTo: '/login' })}>
                다시 로그인
              </AppButton>
            </BoardMessage>
          ) : error && !hasSuccessfulRead ? (
            <BoardMessage tone="danger" message={error}>
              <AppButton tone="brand-outline" onClick={retry}>
                다시 시도
              </AppButton>
            </BoardMessage>
          ) : error && hasSuccessfulRead ? (
            orders.length === 0 ? (
              <div className="flex h-48 flex-col items-center justify-center gap-2.5">
                <p className={text} style={{ ...messageStyle, color: 'var(--color-danger)' }}>
                  {error}
                </p>
                <p className={text} style={messageStyle}>
                  {tab === 'preparing'
                    ? '마지막 확인 당시 수거할 주문이 없었어요.'
                    : '마지막 확인 당시 배송 중인 주문이 없었어요.'}
                </p>
                <AppButton tone="brand-outline" onClick={() => setReloadKey((key) => key + 1)}>
                  다시 시도
                </AppButton>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {refreshing && (
                  <p className={text} style={messageStyle}>
                    최신 정보를 확인하고 있어요…
                  </p>
                )}
                <div className="flex flex-col items-center justify-center gap-2.5">
                  <p className={text} style={{ ...messageStyle, color: 'var(--color-danger)' }}>
                    {error} (이전 목록 표시 중)
                  </p>
                  <AppButton tone="brand-outline" onClick={retry}>
                    다시 시도
                  </AppButton>
                </div>
                <OrderList
                  key={tab}
                  orders={orders}
                  tab={tab}
                  batch={batchSelection}
                  initiallyExpanded={showAllDelivering}
                  uploadingIds={uploadingIds}
                />
              </div>
            )
          ) : refreshing && hasSuccessfulRead && orders.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center gap-2.5">
              <p className={text} style={messageStyle}>
                최신 정보를 확인하고 있어요…
              </p>
              <p className={text} style={messageStyle}>
                {tab === 'preparing'
                  ? '마지막 확인 당시 수거할 주문이 없었어요.'
                  : '마지막 확인 당시 배송 중인 주문이 없었어요.'}
              </p>
            </div>
          ) : orders.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center gap-2.5">
              <p className={text} style={messageStyle}>
                {tab === 'preparing' ? '수거할 주문이 없어요' : '배송 중인 주문이 없어요'}
              </p>
              {tab === 'preparing' && (
                <button
                  type="button"
                  className="m-0 inline min-h-11 cursor-pointer appearance-none border-0 bg-transparent p-0 underline"
                  style={{
                    fontSize: 'var(--font-size-md)',
                    fontWeight: 'var(--fw-bold)',
                    color: 'var(--color-text)',
                  }}
                  onClick={() => router.push('/map')}
                >
                  지도에서 경로 보기
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {refreshing && (
                <p className={text} style={messageStyle}>
                  최신 정보를 확인하고 있어요…
                </p>
              )}
              {error && (
                <div className="flex flex-col items-center justify-center gap-2.5">
                  <p className={text} style={{ ...messageStyle, color: 'var(--color-danger)' }}>
                    {error} (이전 목록 표시 중)
                  </p>
                  <AppButton tone="brand-outline" onClick={retry}>
                    다시 시도
                  </AppButton>
                </div>
              )}
              {batchEntryVisible && (
                <TextButton
                  onClick={() => {
                    setBatchReport(null);
                    setSelectedIds(
                      defaultBatchPickupSelection(preparing, new Date(), { pendingPhotoOrderIds }),
                    );
                    setBatchMode(true);
                  }}
                >
                  여러 주문 한 번에 배송 시작
                </TextButton>
              )}
              <OrderList
                key={tab}
                orders={orders}
                tab={tab}
                batch={batchSelection}
                initiallyExpanded={showAllDelivering}
                uploadingIds={uploadingIds}
              />
            </div>
          )}
        </main>
      </PendingPhotoBadgeProvider>
      </OpenOrderProvider>

      {/* 한 번에 수거: 고른 주문 수를 이름에 쓴 주요 버튼 하나를 하단 바 위에 고정한다(상세 주요 버튼과 같은 자리·크기). */}
      {batchBarVisible && (
        <div
          style={{
            position: 'sticky',
            bottom: 'calc(72px + env(safe-area-inset-bottom))',
            padding: '12px 16px',
            backgroundColor: 'var(--color-bg)',
            boxShadow: 'var(--driver-bar-shadow)',
          }}
        >
          {batchRunning && (
            <p className={cn(text, 'mb-2')} style={{ ...messageStyle, wordBreak: 'keep-all' }}>
              끝날 때까지 이 화면에 있어 주세요. 다른 화면으로 가면 남은 주문은 시작되지 않아요.
            </p>
          )}
          <AppButton
            fullWidth
            size="xl"
            loading={batchRunning}
            disabled={batchRunning || selectedOrders.length === 0 || !batchListFresh}
            onClick={() => {
              if (batchInFlightRef.current) return;
              setBatchConfirmOpen(true);
            }}
          >
            {batchRunning && batchProgress
              ? `배송 시작하는 중 ${batchProgress.done}/${batchProgress.total}`
              : selectedOrders.length > 0
                ? `${selectedOrders.length}곳 배송 시작`
                : '주문을 골라 주세요'}
          </AppButton>
        </div>
      )}

      <BatchPickupConfirmDialog
        opened={batchConfirmVisible}
        content={batchConfirmContent}
        confirmDisabled={batchRunning || !batchListFresh}
        onClose={() => setBatchConfirmOpen(false)}
        onConfirm={() => {
          // 확인한 순간 고른 주문(목록 순서)으로 실행한다. 이후 조회가 바꾼 목록은 이 실행에 섞이지 않는다.
          void startBatchPickup(selectedOrders);
        }}
      />
    </div>
  );
}

function TextButton({
  children,
  disabled,
  onClick,
}: {
  children: ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="m-0 min-h-11 shrink-0 cursor-pointer appearance-none self-start border-0 bg-transparent p-0 underline underline-offset-4 disabled:cursor-not-allowed disabled:opacity-50"
      style={{
        fontSize: 'var(--font-size-md)',
        fontWeight: 'var(--fw-bold)',
        color: 'var(--color-text)',
      }}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** 한 번에 수거 결과 요약. 시작·이미 바뀜·확인 필요 수와 시작하지 못한 주문의 까닭을 보이고 닫을 수 있다. */
function BatchSummaryPanel({
  report: { summary, failures },
  onClose,
}: {
  report: BatchReport;
  onClose: () => void;
}) {
  const { line, notes } = buildBatchPickupSummaryText(summary);
  const problem = summary.alreadyChanged > 0 || summary.needsCheck > 0;
  return (
    <section
      aria-label="한 번에 배송 시작 결과"
      className="mb-3 flex flex-col gap-1.5 rounded-[var(--radius)] p-4"
      style={{
        // 문제 결과가 있으면 빨강 연한 면 + 검정 글자(상세 문제 면과 같다), 아니면 연회색 면.
        backgroundColor: problem ? 'var(--color-danger-surface)' : 'var(--color-surface-muted)',
        wordBreak: 'keep-all',
        overflowWrap: 'anywhere',
      }}
    >
      <p
        className={text}
        style={{
          fontWeight: 'var(--fw-bold)',
          color: 'var(--color-text)',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {line}
      </p>
      {failures.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {failures.map((failure) => (
            <li key={failure.id}>
              <p className={text} style={{ color: 'var(--color-text)' }}>
                {failure.items ? `${failure.place} · ${failure.items}` : failure.place}
              </p>
              <p className={text} style={{ ...messageStyle, color: 'var(--color-text)' }}>
                {failure.reason}
              </p>
            </li>
          ))}
        </ul>
      )}
      {notes.map((note) => (
        <p key={note} className={text} style={{ ...messageStyle, color: 'var(--color-text)' }}>
          {note}
        </p>
      ))}
      <TextButton onClick={onClose}>닫기</TextButton>
    </section>
  );
}

const messageStyle = {
  fontSize: 'var(--font-size-sm)',
  color: 'var(--driver-text-muted)',
} as const;

/**
 * 목록에 배송 중으로 보이지 않는 주문의 대기열 사진 안내(Y3). 기다리는 사진은 "지금 올리기"로 모두 올리고,
 * 멈춘 사진은 원인·주문 보기·확인(지우기)을 보인다.
 */
function PendingPhotoBanner({
  entries,
  now,
}: {
  entries: PendingPhotoSummary[];
  now: number;
}) {
  const [running, setRunning] = useState(false);
  const openOrder = useOpenOrderClick();
  const waiting = entries.filter((entry) => entry.state !== 'failed');
  const failed = entries.filter((entry) => entry.state === 'failed');
  return (
    <section
      aria-label="처리 중인 사진"
      className="mb-3 flex flex-col gap-1.5 rounded-[var(--radius)] p-4"
      style={{
        backgroundColor:
          failed.length > 0 ? 'var(--color-danger-surface)' : 'var(--color-surface-muted)',
      }}
    >
      <p
        className={text}
        style={{
          fontWeight: 'var(--fw-bold)',
          color: 'var(--color-text)',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {pendingPhotoBannerTitle(entries.length)}
      </p>
      {waiting.length > 0 && (
        <>
          <p className={text} style={{ ...messageStyle, color: 'var(--color-text)' }}>
            {PENDING_PHOTO_MESSAGES.WAITING}
          </p>
          <TextButton
            disabled={running}
            onClick={() => {
              if (running) return;
              setRunning(true);
              void runAllPendingPhotosNow().finally(() => setRunning(false));
            }}
          >
            {running ? '올리는 중…' : '지금 올리기'}
          </TextButton>
        </>
      )}
      {failed.map((entry) => (
        <div key={entry.orderId} className="flex flex-col gap-1 pt-1.5">
          <PendingPhotoBadge kind="failed" />
          <p className={text} style={{ ...messageStyle, color: 'var(--color-text)' }}>
            {pendingPhotoStatusMessage(entry, now)}
          </p>
          <div className="flex flex-wrap items-center gap-4">
            <AppLink
              href={`/board/${encodeURIComponent(entry.orderId)}`}
              prefetch={false}
              onClick={(event) => openOrder(event, entry.orderId)}
              className="inline-flex min-h-11 items-center underline underline-offset-4"
              style={{
                fontSize: 'var(--font-size-md)',
                fontWeight: 'var(--fw-bold)',
                color: 'var(--color-text)',
              }}
            >
              주문 보기
            </AppLink>
            <TextButton onClick={() => void dismissPendingPhoto(entry)}>
              확인했어요
            </TextButton>
          </div>
        </div>
      ))}
    </section>
  );
}

function BoardMessage({
  children,
  message,
  tone,
}: {
  children: ReactNode;
  message?: string;
  tone?: 'danger';
}) {
  return (
    <div className="flex h-48 flex-col items-center justify-center gap-2.5">
      {message ? (
        <>
          <p
            className={text}
            style={{
              ...messageStyle,
              color: tone === 'danger' ? 'var(--color-danger)' : messageStyle.color,
            }}
          >
            {message}
          </p>
          {children}
        </>
      ) : (
        <p className={text} style={messageStyle}>
          {children}
        </p>
      )}
    </div>
  );
}

/** 첫 화면에 보이는 행 수. 넘치면 "남은 n곳 더 보기"로 남은 수를 밝힌다(design-direction.md §6). */
const FIRST_SCREEN_ROWS = 5;

function OrderList({
  orders,
  tab,
  batch = null,
  initiallyExpanded = false,
  uploadingIds,
}: {
  orders: DriverListOrder[];
  tab: string;
  /** 한 번에 수거 고르기 모드. 모든 행에 고르기 칸을 둔다. */
  batch?: BatchSelection | null;
  /** 처음부터 모든 행을 보인다. */
  initiallyExpanded?: boolean;
  /** 문 앞 사진이 올라가기를 기다리는 주문 ID. */
  uploadingIds: ReadonlySet<string>;
}) {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  // 고르기 모드는 배송일마다 묶고 모든 행을 보인다. 미리 고른 주문이 "더 보기" 뒤에 가려지지 않게 한다.
  if (batch) {
    return groupBatchPickupByDay(orders, new Date()).map((group) => (
      <OrderGroup
        key={group.key}
        title={group.title}
        action={<SelectAllButton orders={group.orders} batch={batch} />}
        total={group.orders.length}
        orders={group.orders}
        tab={tab}
        batch={batch}
      />
    ));
  }
  // 수거 대기 탭은 내게 배정된 주문과 아직 아무도 맡지 않은 주문을 나눠 보인다.
  // 배정 여부가 없는 이전 API 응답이면 groupPreparingOrders가 null을 돌려 예전처럼 한 묶음이다.
  const groups = tab === 'preparing' ? groupPreparingOrders(orders) : null;
  if (groups) {
    // 두 묶음을 합쳐 첫 화면 5행이다. 내 수거가 먼저 채우고, 더 보기는 가려진 전체 수를 보인다.
    const shown = expanded
      ? { mine: groups.mine, available: groups.available, hidden: 0 }
      : takePreparingFirstScreen(groups, FIRST_SCREEN_ROWS);
    return (
      <>
        {shown.mine.length > 0 && (
          <OrderGroup
            title="내 수거"
            total={groups.mine.length}
            orders={shown.mine}
            tab={tab}
          />
        )}
        {shown.available.length > 0 && (
          <OrderGroup
            title="맡을 수 있는 주문"
            hint="주문을 열어 배송을 시작하면 내 주문이 돼요."
            total={groups.available.length}
            orders={shown.available}
            tab={tab}
          />
        )}
        <ShowMoreButton hidden={shown.hidden} onClick={() => setExpanded(true)} />
      </>
    );
  }

  // 배송 중 탭에서는 보류가 아닌 첫 배송지를 "다음 배송지"로 크게 보인다. 순서는 목록 응답 순서다.
  // 사진이 올라가기를 기다리거나 보류된 주문이 있으면 "배송할 주문"·"사진 올리는 중"·"보류"로 나누고, 뒤 두 묶음은 첫 화면 행 수를 따로 센다.
  const delivering = tab === 'delivering' ? groupDeliveringOrders(orders, uploadingIds) : null;
  if (delivering) {
    const shown = expanded
      ? { ...delivering, hidden: 0 }
      : takeDeliveringFirstScreen(delivering, FIRST_SCREEN_ROWS);
    const nextCard = shown.next && <OrderCard order={shown.next} tab={tab} variant="next" />;
    const toDeliverTotal = delivering.rest.length + (delivering.next ? 1 : 0);
    if (delivering.held.length > 0 || delivering.uploading.length > 0) {
      // 더 보기는 가려진 행이 있는 묶음 끝에 그 묶음의 가려진 수로 둔다. 보류 묶음 밑에 두면 누른 뒤
      // 위쪽 "배송할 주문"에 행이 늘어 어디가 펼쳐졌는지 찾아야 한다.
      const restHidden = delivering.rest.length - shown.rest.length;
      const uploadingHidden = delivering.uploading.length - shown.uploading.length;
      const heldHidden = delivering.held.length - shown.held.length;
      return (
        <>
          {toDeliverTotal > 0 && (
            <OrderGroup
              title="배송할 주문"
              total={toDeliverTotal}
              orders={shown.rest}
              tab={tab}
              lead={nextCard}
              footer={<ShowMoreButton hidden={restHidden} onClick={() => setExpanded(true)} />}
            />
          )}
          {delivering.uploading.length > 0 && (
            <OrderGroup
              title="사진 올리는 중"
              hint="이미 다녀온 곳이에요. 사진이 올라가면 배송이 끝나요."
              total={delivering.uploading.length}
              orders={shown.uploading}
              tab={tab}
              footer={<ShowMoreButton hidden={uploadingHidden} onClick={() => setExpanded(true)} />}
            />
          )}
          {delivering.held.length > 0 && (
            <OrderGroup
              title="보류"
              total={delivering.held.length}
              orders={shown.held}
              tab={tab}
              footer={<ShowMoreButton hidden={heldHidden} onClick={() => setExpanded(true)} />}
            />
          )}
        </>
      );
    }
    return (
      <>
        {nextCard}
        <OrderRows orders={shown.rest} tab={tab} />
        <ShowMoreButton hidden={shown.hidden} onClick={() => setExpanded(true)} />
      </>
    );
  }

  return (
    <>
      <OrderRows orders={expanded ? orders : orders.slice(0, FIRST_SCREEN_ROWS)} tab={tab} />
      <ShowMoreButton
        hidden={expanded ? 0 : Math.max(0, orders.length - FIRST_SCREEN_ROWS)}
        onClick={() => setExpanded(true)}
      />
    </>
  );
}

/** 날짜 묶음의 고를 수 있는 주문을 한 번에 고르거나 푼다. 고를 수 있는 주문이 2건 이상일 때만 보인다. */
function SelectAllButton({ orders, batch }: { orders: DriverListOrder[]; batch: BatchSelection }) {
  const ids = orders
    .filter((order) =>
      isBatchPickupSelectable(order, { pendingPhotoOrderIds: batch.pendingPhotoOrderIds }),
    )
    .map((order) => order.id);
  if (ids.length < 2) return null;
  const allSelected = ids.every((id) => batch.selectedIds.has(id));
  return (
    <TextButton disabled={batch.disabled} onClick={() => batch.onChange(ids, !allSelected)}>
      {allSelected ? '모두 풀기' : '모두 고르기'}
    </TextButton>
  );
}

function OrderGroup({
  title,
  hint,
  action,
  lead,
  footer,
  total,
  orders,
  tab,
  batch = null,
}: {
  title: string;
  hint?: string;
  /** 제목 줄 오른쪽에 두는 버튼. */
  action?: ReactNode;
  /** 행 목록 앞에 두는 카드(배송 중 탭의 "다음 배송지"). */
  lead?: ReactNode;
  /** 행 목록 뒤에 두는 것(이 묶음의 "남은 n곳 더 보기"). */
  footer?: ReactNode;
  /** 묶음 전체 행 수. orders는 첫 화면에 보이는 앞부분일 수 있다. */
  total: number;
  orders: DriverListOrder[];
  tab: string;
  batch?: BatchSelection | null;
}) {
  return (
    <section className="flex flex-col gap-1" aria-label={title}>
      <div className="flex items-center justify-between gap-3">
        <h2
          className="m-0"
          style={{
            fontSize: 'var(--font-size-md)',
            fontWeight: 'var(--fw-bold)',
            color: 'var(--color-text)',
            lineHeight: 1.4,
          }}
        >
          {title}
          <span className="ml-1.5" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {total}
          </span>
        </h2>
        {action}
      </div>
      {hint && (
        <p className={text} style={messageStyle}>
          {hint}
        </p>
      )}
      {lead}
      <OrderRows orders={orders} tab={tab} batch={batch} />
      {footer}
    </section>
  );
}

/** 한 번에 수거 고르기 칸. 고를 수 없는 주문은 꺼진 칸과 까닭을 보인다. */
function toRowSelection(order: DriverListOrder, batch: BatchSelection): OrderRowSelection {
  const reason = batchPickupBlockReason(order, {
    pendingPhotoOrderIds: batch.pendingPhotoOrderIds,
  });
  const checked = reason === null && batch.selectedIds.has(order.id);
  return {
    checked,
    disabled: batch.disabled || reason !== null,
    onToggle: () => {
      if (reason === null) batch.onChange([order.id], !checked);
    },
    note: batchPickupBlockLabel(reason),
  };
}

function OrderRows({
  orders,
  tab,
  batch = null,
}: {
  orders: DriverListOrder[];
  tab: string;
  batch?: BatchSelection | null;
}) {
  if (orders.length === 0) return null;
  return (
    <ul className="m-0 list-none p-0">
      {orders.map((order, index) => (
        <li key={order.id} style={index === 0 ? undefined : { borderTop: 'var(--border)' }}>
          <OrderCard
            order={order}
            tab={tab}
            selection={batch ? toRowSelection(order, batch) : undefined}
          />
        </li>
      ))}
    </ul>
  );
}

function ShowMoreButton({ hidden, onClick }: { hidden: number; onClick: () => void }) {
  if (hidden <= 0) return null;
  return (
    <button
      type="button"
      className="flex min-h-12 w-full cursor-pointer appearance-none items-center justify-center rounded-[var(--radius)] border-0 p-0"
      style={{
        backgroundColor: 'var(--color-surface-muted)',
        color: 'var(--color-text)',
        fontSize: 'var(--font-size-md)',
        fontWeight: 'var(--fw-bold)',
      }}
      onClick={onClick}
    >
      남은 {hidden}곳 더 보기
    </button>
  );
}

/**
 * 배송지 점 띠와 진행 한 줄. 목록 API가 주는 값(배송 중·보류·수거 대기 주문)만으로 그린다.
 * 숫자 기준: 점 띠와 진행 줄은 "내 주문"(배송 중·보류·내 수거)을 세고, 아무도 맡지 않은 주문은 점 띠에 그리지 않고
 * 진행 줄의 "맡을 수 있는 n곳"으로만 센다. 탭 숫자는 탭의 전체 행 수(내 수거 + 맡을 수 있는 주문)다.
 * 줄 끝의 "오늘 완료 n곳"은 목록이 아니라 기사 요약(GET /driver/summary)의 값이고, 읽지 못하면 그 부분만 숨긴다.
 * 1곳 이상이면 오늘 완료 내역(/board/completed)으로 가는 링크다.
 * 도착 예상 시간은 기사 API에 없어 쓰지 않는다(design-direction.md §3.5).
 */
function DeliveryProgress({
  preparing,
  delivering,
  uploadingIds,
  completedToday,
}: {
  preparing: DriverListOrder[];
  delivering: DriverListOrder[];
  /** 문 앞 사진이 올라가기를 기다리는 주문 ID. 남은 배송에서 빼고 따로 센다. */
  uploadingIds: ReadonlySet<string>;
  completedToday: number | null;
}) {
  const held = delivering.filter((order) => order.status === 'DELIVERY_HELD').length;
  const uploading = delivering.filter(
    (order) => order.status === 'DELIVERING' && uploadingIds.has(order.id),
  ).length;
  const toDeliver = delivering.length - held - uploading;
  // 배정 여부를 알면 수거는 내 주문만 세고, 아무도 맡지 않은 주문은 따로 센다.
  const preparingGroups = groupPreparingOrders(preparing);
  // 점 띠에는 내 수거만 그린다. 배정 여부를 모르는 이전 응답이면 예전처럼 수거 대기 전체를 그린다.
  const myPreparing = preparingGroups ? preparingGroups.mine : preparing;
  return (
    <div className="mt-2 flex flex-col gap-1.5">
      {myPreparing.length + delivering.length > 0 && (
        <div aria-hidden="true" className="flex flex-wrap gap-1.5">
          {delivering.map((order) => (
            <span
              key={order.id}
              className="block size-2.5 rounded-full"
              style={{
                backgroundColor:
                  order.status === 'DELIVERY_HELD' ? 'var(--color-danger)' : 'var(--color-text)',
              }}
            />
          ))}
          {myPreparing.map((order) => (
            <span
              key={order.id}
              className="block size-2.5 rounded-full"
              style={{ boxShadow: 'inset 0 0 0 2px var(--driver-text-muted)' }}
            />
          ))}
        </div>
      )}
      <p
        className={text}
        style={{
          fontSize: 'var(--font-size-sm)',
          color: 'var(--driver-text-muted)',
          fontVariantNumeric: 'tabular-nums',
          // 항목이 늘어 두 줄이 될 때 "오늘 / 완료"처럼 항목 중간에서 끊기지 않게 항목마다 한 덩어리로 묶고
          // 항목 사이(" · ")에서만 줄을 바꾼다. keep-all만으로는 낱말 사이 줄바꿈을 막지 못한다.
          wordBreak: 'keep-all',
        }}
      >
        <span className="whitespace-nowrap">남은 배송 {toDeliver}곳</span>
        {uploading > 0 && (
          <>
            {' · '}
            <span className="whitespace-nowrap">사진 올리는 중 {uploading}곳</span>
          </>
        )}
        {held > 0 && (
          <>
            {' · '}
            <span
              className="whitespace-nowrap"
              style={{ color: 'var(--color-danger)', fontWeight: 'var(--fw-bold)' }}
            >
              보류 {held}곳
            </span>
          </>
        )}
        {' · '}
        <span className="whitespace-nowrap">수거 {myPreparing.length}곳</span>
        {preparingGroups && preparingGroups.available.length > 0 && (
          <>
            {' · '}
            <span className="whitespace-nowrap">
              맡을 수 있는 {preparingGroups.available.length}곳
            </span>
          </>
        )}
        {completedToday !== null && completedToday > 0 && (
          <>
            {' · '}
            {/* 손님 문의에 답할 때 오늘 마친 배송·사진을 다시 보는 화면으로 간다. 0곳이면 볼 것이 없어 글자만 둔다. */}
            <AppLink
              href="/board/completed"
              prefetch={false}
              // 글줄 높이는 그대로 두고 위아래 여백으로 누를 자리만 넓힌다(인라인 요소의 세로 여백은 줄을 밀지 않는다).
              className="whitespace-nowrap py-2 underline underline-offset-4"
              style={{ color: 'var(--color-text)', fontWeight: 'var(--fw-bold)' }}
            >
              오늘 완료 {completedToday}곳
            </AppLink>
          </>
        )}
        {completedToday === 0 && (
          <>
            {' · '}
            <span className="whitespace-nowrap">오늘 완료 0곳</span>
          </>
        )}
      </p>
    </div>
  );
}
