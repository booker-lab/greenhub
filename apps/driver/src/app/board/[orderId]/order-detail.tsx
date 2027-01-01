'use client';

import type { RedeliveryPaymentActionability } from '@greenhub/shared';
import { apiPathSegment, isNightNoticeTime } from '@greenhub/shared';
import { toast } from '@greenhub/ui/components/toast';
import { cn } from '@greenhub/ui/lib/utils';
import { signOut, useSession } from 'next-auth/react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { AppButton } from '@/components/app-button';
import { TOAST_WARNING } from '@/components/app-toaster';
import { actionBar, backButton, card, chip, chipTone, sectionTitle, text } from '@/components/look';
import type { DriverListOrder } from '@/components/OrderCard';
import { PendingPhotoNotice } from '@/components/pending-photo-notice';
import { Spinner } from '@/components/spinner';
import { useNightNoticeRefresh } from '@/hooks/useNightNoticeRefresh';
import { useRevalidateOnReturn } from '@/hooks/useRevalidateOnReturn';
import {
  addressHeadline,
  headlineFontSize,
  isPreAssignmentOrder,
  preAssignmentNote,
  splitDeliveryAddress,
} from '@/lib/address-parts';
import { apiFetch, apiRead } from '@/lib/api';
import { isApiTimeoutError } from '@/lib/api-timeout';
import { markSheetHold, markSheetResume } from '@/lib/delivery-sheet/browser';
import type { SheetResumeStep } from '@/lib/delivery-sheet/store';
import { DRIVER_OPS_CONTACT } from '@/lib/ops-contact';
import { type DriverOrderItem, orderItemLines, orderItemsLabel } from '@/lib/order-quantity';
import { readPickupPlace } from '@/lib/pickup-place';
import { buildOrderMapLink } from '../../map/_lib/map-navigation-link';
import { HOLD_NOT_SAVED_MESSAGE } from '../_lib/delivery-hold-form';
import {
  buildDriverOrderDetailScope,
  buildDriverStatusConfirmContent,
  classifyDriverOrderCommandError,
  DRIVER_NON_REDELIVERABLE_HOLD_MESSAGE,
  type DriverOrderReadback,
  type DriverOrderReadErrorKind,
  type DriverStatusConfirmKind,
  type DriverStatusReadbackNotice,
  driverDetailListHref,
  driverOrderItemCount,
  isDriverHoldEntryVisible,
  isDriverHoldResumable,
  isDriverOrderCommandAllowed,
  isDriverOrderCommandContinuationCurrent,
  isDriverOrderStatusAck,
  isDriverPhotoEntryAllowed,
  isDriverStatusConfirmCurrent,
  readDriverDetailBackContext,
  readDriverOrderCommandErrorCodeFromResponse,
  resolveDriverCommandSuccessMessage,
  resolveDriverDetailBackAction,
  resolveDriverOrderNotFoundScreen,
  resolveDriverStatusCommandReadback,
  resolveDriverStatusReadbackNotice,
  shouldPreserveDriverOrderOnReadError,
  toDriverOrderNetworkError,
  toDriverOrderReadError,
} from '../_lib/driver-order-detail';
import {
  closeInPlace,
  pushInPlace,
  useAppRouter,
  useGoToList,
  useInPlaceParams,
  useInsideList,
} from '../_lib/in-place-navigation';
import { isPhotoOpen, openPhotoHref } from '../_lib/in-place-path';
import { toListPreviewOrder } from '../_lib/list-preview-order';
import { wasOrderRecentlyCompleted } from '../_lib/recent-completion';
import {
  getRedeliveryPaymentPresentation,
  isDeliveryStartAllowed,
} from '../_lib/redelivery-payment';
import {
  type DeliveryHold,
  DeliveryHoldModal,
  HOLD_REASON_LABEL,
  HOLD_UNCERTAIN_READBACK_WARNING,
} from './_components/DeliveryHoldModal';
import { StatusConfirmDialog } from './_components/StatusConfirmDialog';
import {
  failStalePendingPhoto,
  subscribePendingPhotoCompleted,
  usePendingPhotos,
} from './photo/pending-photo-client';
import { isPendingPhotoStaleForOrderStatus } from './photo/pending-photo-policy';
import { PhotoCaptureScreen } from './photo/photo-capture';

type Order = {
  id?: string;
  schemaVersion?: number;
  roundId?: string | null;
  storeId: string;
  status: string;
  deliveryMethod: string;
  buyerName?: string;
  address?: string;
  deliveryAddress?: { address?: string };
  hubName?: string;
  hubAddress?: string;
  productName?: string;
  quantity?: number;
  items?: DriverOrderItem[];
  preparedAt?: string | null;
  updatedAt?: string | null;
  sellerPhone?: string;
  buyerPhone?: string;
  requestNote?: string | null;
  deliveryHold?: DeliveryHold | null;
  redeliveryPayment?: RedeliveryPaymentActionability;
  // 배정 여부. 응답에 없으면 확인 창이 배정 사실을 단정하지 않는다(buildDriverStatusConfirmContent).
  assignedToMe?: boolean;
  // 수거 대기 주문의 수거 가게 이름·주소(가게 문서 name·address). 없으면 수거 장소를 숨긴다.
  pickupStoreName?: string;
  pickupAddress?: string;
  // 상세 조회 전에 목록 값으로 먼저 그린 주문(list-preview-order.ts). 최신 상태가 아니라 상태 변경은 막는다.
  listPreview?: true;
};

const METHOD_LABEL: Record<string, string> = {
  direct: '직배송',
  hub: '거점 픽업',
  parcel: '택배',
};

// STATUS ACK-uncertain convergence contract (NO_RESEND + AUTHORITATIVE_GET).
// B(2xx malformed) / C(ACK mismatch) / F(other 4xx) / G(5xx) / H(network) 모두
// 같은 PATCH를 자동 재전송하지 않고 authoritative GET으로 수렴한다.
// "다시 시도해주세요" 같은 same-command resend 유도 copy를 쓰지 않는다.
// 같은 동작은 버튼 비활성(commandsAllowed)으로 막으므로 안내는 "상태 확인" 하나만 권한다(D-14).
const STATUS_UNCERTAIN_CONVERGENCE_MESSAGE = '처리됐는지 확인하는 중이에요.';
const STATUS_UNCERTAIN_READBACK_WARNING =
  "처리됐는지 아직 확인하지 못했어요. 연결이 돌아오면 '상태 확인'을 눌러 주세요.";
// ACK는 받았지만 뒤이은 조회가 실패한 경우. 처리는 됐으므로 재전송 없이 상태 확인만 권한다.
const STATUS_APPLIED_READBACK_WARNING =
  "처리는 됐지만 최신 상태를 아직 확인하지 못했어요. 연결이 돌아오면 '상태 확인'을 눌러 주세요.";
// 시간 초과(apiFetch 기본 제한, lib/api-timeout.ts)도 같은 ACK-uncertain 수렴을 따른다.
const STATUS_TIMEOUT_CONVERGENCE_MESSAGE = '응답이 늦어요. 처리됐는지 확인하는 중이에요.';
// 목록에서 받아 둔 정보만 보이는 때(신호가 없어 상세를 읽지 못함).
const LIST_PREVIEW_MESSAGE =
  '신호가 약해 목록에서 본 정보만 보여요. 전화번호와 요청사항은 신호가 잡히면 보여요.';
// 불확실 수렴 뒤 fresh GET 판정 결과 안내(처리 확인·미반영·목록 수렴)는 resolveDriverStatusReadbackNotice가
// 정하고, 자동 수렴과 "상태 확인"(R-08)이 같이 쓴다.

/**
 * 주문 상세. 서버 화면(page.tsx)과 배송 목록(_client.tsx, 앱 안에서 열기)이 함께 쓴다.
 * listOrder는 목록이 받아 둔 그 주문이고, 배송 중이면 상세 조회가 끝나기 전에 먼저 그린다.
 */
export function OrderDetail({
  orderId,
  listOrder,
}: {
  orderId: string;
  listOrder?: DriverListOrder | null;
}) {
  const { data: session, status: sessionStatus } = useSession();
  const router = useAppRouter();
  const goToList = useGoToList();
  const insideList = useInsideList();
  // 촬영 화면은 이 화면 안에서 연다. 주소만 바뀌고 서버 이동이 없어 신호가 없어도 열린다.
  const photoOpen = isPhotoOpen(useInPlaceParams());
  // 목록과 상세는 API가 같은 규칙으로 싣는다(driver-order-read-model.ts). 목록에 없는 칸은 비어 있다.
  const [listPreview] = useState(() => toListPreviewOrder(listOrder) as Order | null);
  const [order, setOrder] = useState<Order | null>(listPreview);
  const [loading, setLoading] = useState(false);
  const [holdOpened, setHoldOpened] = useState(false);
  // 배송 시작·재개 확인 창(D-02). 확인 전에는 PATCH를 보내지 않는다.
  const [confirmKind, setConfirmKind] = useState<DriverStatusConfirmKind | null>(null);
  useNightNoticeRefresh(confirmKind !== null);
  const [readLoading, setReadLoading] = useState(listPreview === null);
  const [readRefreshing, setReadRefreshing] = useState(false);
  const [readError, setReadError] = useState<{
    kind: DriverOrderReadErrorKind;
    message: string;
  } | null>(null);
  // readback 실패는 command 실패와 분리한다: ACK된 명령은 재전송하지 않고 상태 재확인만 안내한다.
  const [readbackWarning, setReadbackWarning] = useState<string | null>(null);
  const [readKey, setReadKey] = useState(0);
  // 이 주문의 완료 사진이 이 기기 대기열에 있으면(Y3) 안내와 "지금 다시 올리기"를 보이고 사진 완료 버튼을 끈다.
  const pendingPhotos = usePendingPhotos(session?.user.id);
  const pendingPhoto = pendingPhotos.entries.find((entry) => entry.orderId === orderId) ?? null;
  const pendingPhotoNotice =
    pendingPhoto && session?.user.id ? <PendingPhotoNotice entry={pendingPhoto} /> : null;
  // 대기열이 이 주문을 완료로 수렴하면 다시 조회한다(완료 주문은 "배송을 마친 주문이에요"로 바뀐다).
  useEffect(
    () =>
      subscribePendingPhotoCompleted((completedOrderId) => {
        if (completedOrderId === orderId) setReadKey((key) => key + 1);
      }),
    [orderId],
  );
  // 사진이 촬영 뒤 보류로 거절됐으면 이 화면의 보류 표시가 옛것이다. 다시 읽어 새로 찍는 사진에 지금 표시를 묶는다.
  const rejectedByHold = pendingPhoto?.lastFailure === 'STALE_HOLD';
  useEffect(() => {
    if (rejectedByHold) setReadKey((key) => key + 1);
  }, [rejectedByHold]);
  // 조회한 주문이 보류·수거 대기로 보이면 실행기가 서버에서 다시 읽어, 정말 그러면 예전 사진을 멈춘다(사진 바이트 삭제).
  // 다시 배송 중이 되어도 그 사진이 새 배송을 완료하지 않게 한다. 보내는 중이면 실행기가 건드리지 않는다.
  const staleUserId = session?.user.id;
  const staleOrderStatus = order?.id === orderId ? order.status : null;
  const staleReadSettled =
    readError === null && readbackWarning === null && !readLoading && !readRefreshing;
  const pendingPhotoState = pendingPhoto?.state ?? null;
  useEffect(() => {
    if (!staleUserId || !staleReadSettled || pendingPhotoState === null) return;
    if (pendingPhotoState === 'failed' || !isPendingPhotoStaleForOrderStatus(staleOrderStatus)) {
      return;
    }
    void failStalePendingPhoto(staleUserId, orderId);
  }, [staleUserId, staleReadSettled, staleOrderStatus, pendingPhotoState, orderId]);
  const readSeqRef = useRef(0);
  const commandSeqRef = useRef(0);
  const hasOrderRef = useRef(false);
  // detail scope: order identity + user id + role. 같은 사용자의 토큰 갱신은 화면 자료를 두고 다시 읽는다.
  // orderId·auth scope가 바뀌면 이전 scope의 order/PII를 절대 남기지 않는다.
  const readScopeRef = useRef<string | null>(null);
  // render 중 동기 갱신되는 live scope: command continuation이 effect 실행 전
  // 전환도 감지할 수 있도록 현재 principal을 항상 반영한다.
  const liveScopeRef = useRef<string | null>(null);
  liveScopeRef.current = buildDriverOrderDetailScope({
    orderId,
    userId: session?.user.id,
    role: session?.user.role,
    token: session?.user.accessToken,
  });
  // C1: status command dispatch의 실제 authority. loading UI state와 분리된 ref 기반
  // in-flight guard이며, React state의 비동기 반영만으로는 막을 수 없는 동일 frame
  // double-click/double-submit에서도 두 번째 PATCH dispatch를 차단한다.
  const inFlightRef = useRef(false);
  // 응답 불확실 경고(readbackWarning)를 남긴 요청의 목표 상태. "상태 확인"이 다시 읽은 결과를
  // 자동 수렴과 같은 규칙으로 안내하는 데만 쓴다(R-08). 이 값으로 요청을 다시 보내지 않는다.
  const uncertainStatusRef = useRef<string | null>(null);
  // "상태 확인"을 연달아 눌러도 조회·안내가 한 번만 나가게 한다.
  const [rechecking, setRechecking] = useState(false);
  const recheckingRef = useRef(false);

  const readDetail = useCallback(
    async (token: string, signal?: AbortSignal): Promise<DriverOrderReadback> => {
      readSeqRef.current += 1;
      const seq = readSeqRef.current;
      const isCurrent = () => seq === readSeqRef.current;
      const background = hasOrderRef.current;
      if (background) {
        setReadRefreshing(true);
      } else {
        setReadLoading(true);
      }
      setReadError(null);
      let readback: DriverOrderReadback;
      try {
        const response = await apiRead(`/driver/orders/${encodeURIComponent(orderId)}`, token, {
          signal,
        });
        if (!isCurrent()) return { kind: 'stale' };
        if (!response.ok) {
          const failure = toDriverOrderReadError(response.status);
          // AUTH_ERROR·NOT_FOUND는 authority loss/absence이므로 이전 order를 즉시 제거한다.
          // FETCH_ERROR만 일시적 refresh 실패로 이전 내용을 stale로 유지할 수 있다.
          if (shouldPreserveDriverOrderOnReadError(failure.kind, hasOrderRef.current)) {
            setReadError({ kind: failure.kind, message: failure.message });
          } else {
            hasOrderRef.current = false;
            setOrder(null);
            setReadError({ kind: failure.kind, message: failure.message });
            setReadbackWarning(null);
          }
          readback = { kind: 'error', errorKind: failure.kind };
        } else {
          const payload = (await response.json()) as Order;
          if (!isCurrent()) return { kind: 'stale' };
          hasOrderRef.current = true;
          setOrder(payload);
          setReadError(null);
          // fresh authoritative read는 이전 readback 불확실성을 해소한다.
          setReadbackWarning(null);
          readback = { kind: 'order', status: payload.status };
        }
      } catch (cause: unknown) {
        // effect 정리로 취소된 조회(AbortError)는 사용자 오류로 표시하지 않는다.
        if (
          !isCurrent() ||
          signal?.aborted ||
          (cause instanceof DOMException && cause.name === 'AbortError')
        ) {
          return { kind: 'stale' };
        }
        // 시간 초과(ApiTimeoutError)는 AbortError가 아니므로 여기서 FETCH_ERROR로 수렴한다.
        const failure = toDriverOrderNetworkError();
        if (!hasOrderRef.current) setOrder(null);
        setReadError({ kind: failure.kind, message: failure.message });
        readback = { kind: 'error', errorKind: failure.kind };
      }
      if (!isCurrent()) return { kind: 'stale' };
      setReadLoading(false);
      setReadRefreshing(false);
      return readback;
    },
    [orderId],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: readKey is an intentional manual-refresh trigger, orderId/readDetail stay explicit for readability
  useEffect(() => {
    const token = session?.user.accessToken;
    if (!token) {
      // usable token 없음을 not-found/empty로 표시하지 않는다.
      // token 상실·session loading 역시 authority loss이므로 이전 scope 잔여물을 모두 제거한다.
      // 이전 scope에서 시작된 command continuation도 scope/sequence 무효화로 차단한다.
      readSeqRef.current += 1;
      commandSeqRef.current += 1;
      inFlightRef.current = false;
      // stale command loading은 새 scope 소유자가 직접 해제한다: stale finally는
      // 새 scope를 덮지 않도록 guard되므로 여기서 해제하지 않으면 leaking된다.
      setLoading(false);
      readScopeRef.current = buildDriverOrderDetailScope({
        orderId,
        userId: session?.user.id,
        role: session?.user.role,
        token,
      });
      setOrder(null);
      hasOrderRef.current = false;
      setReadError({ kind: 'AUTH_ERROR', message: '로그인 정보를 다시 확인해 주세요.' });
      setReadbackWarning(null);
      setReadLoading(false);
      setReadRefreshing(false);
      return;
    }
    const nextScope = buildDriverOrderDetailScope({
      orderId,
      userId: session?.user.id,
      role: session?.user.role,
      token,
    });
    const firstScope = readScopeRef.current === null;
    if (readScopeRef.current !== nextScope) {
      // orderId 또는 user/role scope 변경: 이전 주문·PII·readError/readback을
      // 새 scope에 남기지 않는다. 진행 중이던 이전 scope read는 seq 무효화로,
      // 이전 scope command는 command sequence 무효화로 덮어쓰기를 막는다.
      readSeqRef.current += 1;
      commandSeqRef.current += 1;
      inFlightRef.current = false;
      // orderId·user/role 전환도 새 scope가 command loading을 소유하고 해제한다.
      setLoading(false);
      readScopeRef.current = nextScope;
      hasOrderRef.current = false;
      setOrder(null);
      setReadError(null);
      setReadbackWarning(null);
      setReadLoading(true);
      setReadRefreshing(false);
      // 처음 열 때만 목록 값으로 먼저 그린다. 그 뒤 로그인 범위가 바뀌면 쓰지 않는다.
      if (firstScope && listPreview) {
        hasOrderRef.current = true;
        setOrder(listPreview);
        setReadLoading(false);
      }
    }
    // 화면을 떠나거나 orderId·세션이 바뀌면 진행 중인 조회를 취소한다. 순번 가드는 그대로 둔다.
    const controller = new AbortController();
    void readDetail(token, controller.signal);
    return () => controller.abort();
  }, [
    orderId,
    session?.user.id,
    session?.user.role,
    session?.user.accessToken,
    sessionStatus,
    readKey,
    readDetail,
    listPreview,
  ]);

  // 카카오맵·전화에 다녀오면 다시 읽는다. 그 사이 판매자가 보류한 주문을 배송 중으로 보지 않게 한다.
  // 상태 변경을 보내는 중이면 그 결과 조회와 겹치지 않게 건너뛴다.
  useRevalidateOnReturn(() => {
    if (inFlightRef.current || recheckingRef.current) return;
    setReadKey((key) => key + 1);
  });

  // 주문이 사라지면(권한 상실·주문 없음·scope 전환) 열어 둔 확인 창도 버린다. 다시 불러온 주문 위에 저절로 뜨지 않게 한다.
  useEffect(() => {
    if (order === null) setConfirmKind(null);
  }, [order]);

  async function updateStatus(status: string) {
    // C1: dispatch 직전에 ref를 선점한다. 이미 진행 중인 command가 있으면
    // 두 번째 PATCH를 dispatch하지 않고 즉시 복귀한다.
    if (inFlightRef.current) return;
    if (!order || !session) return;
    // fail-closed: stale read confidence에서는 위험 command를 실행하지 않는다.
    // AUTH/NOT_FOUND는 원칙적으로 order가 제거된 상태이며, FETCH stale·readback 미확인도 차단한다.
    if (
      !isDriverOrderCommandAllowed({
        hasOrder: order !== null && !order.listPreview,
        readErrorKind: readError?.kind ?? null,
        hasReadbackWarning: readbackWarning !== null,
      })
    ) {
      return;
    }
    const token = session.user.accessToken;
    commandSeqRef.current += 1;
    const cmdSeq = commandSeqRef.current;
    const cmdScope = buildDriverOrderDetailScope({
      orderId,
      userId: session.user.id,
      role: session.user.role,
      token,
    });
    const cmdOrderId = orderId;
    const isCommandCurrent = () =>
      cmdOrderId === liveScopeRef.current?.split('::')[0] &&
      isDriverOrderCommandContinuationCurrent({
        snapshotSeq: cmdSeq,
        snapshotScope: cmdScope,
        currentSeq: commandSeqRef.current,
        currentScope: liveScopeRef.current,
      });
    // ACK-uncertain 수렴(authoritative GET) 결과로 마무리한다. 같은 PATCH는 자동 재전송하지 않는다.
    // 이미 전이됐으면 성공으로, 반영 안 됐으면 fresh 상태 그대로 다시 누를 수 있게 둔다.
    // 조회 실패면 readDetail이 남긴 FETCH_ERROR·불확실 경고로 fail-closed를 유지한다.
    // 완료 전이 요청 뒤 상세 404(LEFT_DRIVER_SCOPE)는 완료 ACK 경로와 같이 목록 조회로 수렴한다.
    const settleUncertainReadback = (readback: DriverOrderReadback) => {
      if (!isCommandCurrent()) return;
      const notice = resolveDriverStatusReadbackNotice({ requestedStatus: status, readback });
      if (!notice) return;
      toast.add(readbackNoticeToast(notice));
      if (notice.goToList) goToList('/board?tab=delivering');
    };
    // 시작·재개 성공 알림(R-06)에 쓸 출발 상태와 동·호수(거점은 거점 이름)는 보낸 순간의 주문에서 읽는다.
    const fromStatus = order.status;
    const successPlace = readAddressParts(order).detail;
    inFlightRef.current = true;
    uncertainStatusRef.current = status;
    setLoading(true);
    setReadbackWarning(null);
    // 보류한 주문을 다시 시작하면 배송표의 보류 표시도 맞춘다.
    const userId = session?.user.id;
    const sentAt = Date.now();
    const noteResume = (step: SheetResumeStep) => {
      if (status === 'DELIVERING' && userId) markSheetResume(userId, orderId, step, sentAt);
    };
    noteResume('sent');
    try {
      const res = await apiFetch(
        `/stores/${apiPathSegment(order.storeId)}/orders/${apiPathSegment(orderId)}/status`,
        token,
        { method: 'PATCH', body: JSON.stringify({ status }) },
      );
      if (!res.ok && res.status < 500) noteResume('rejected');
      if (!isCommandCurrent()) return;
      // 응답 전에 시작한 조회(보내는 동안 토큰이 갱신됨 등)는 이전 상태를 읽었을 수 있다. 버리고 아래에서 다시 읽는다.
      readSeqRef.current += 1;
      setReadRefreshing(false);
      if (!res.ok) {
        // 401은 envelope code와 무관하게 authority loss다. body 파싱 없이 즉시
        // protected order/PII/command authority를 clear하고 AUTH_ERROR로 수렴한다.
        if (res.status === 401) {
          hasOrderRef.current = false;
          setOrder(null);
          setReadError({
            kind: 'AUTH_ERROR',
            message: '로그인 정보를 다시 확인해 주세요.',
          });
          setReadbackWarning(null);
          return;
        }
        // error-code aware command recovery: envelope code를 안전하게 읽는다.
        // body 파싱 실패는 null이며 그 자체가 same-command resend를 유도하지 않는다.
        const errorCode = await readDriverOrderCommandErrorCodeFromResponse(res);
        if (!isCommandCurrent()) return;
        const recovery = classifyDriverOrderCommandError({
          status: res.status,
          code: errorCode,
        });
        // 403 AUTHORITY + unknown/missing-code 403 fail-closed authority loss.
        // 이전 protected order/PII를 유지하는 흐름을 남기지 않는다.
        if (recovery === 'AUTHORITY_LOSS') {
          hasOrderRef.current = false;
          setOrder(null);
          setReadError({
            kind: 'AUTH_ERROR',
            message: '로그인 정보를 다시 확인해 주세요.',
          });
          setReadbackWarning(null);
          return;
        }
        // 403/409 + STATE_CONFLICT: 로그인 상실이 아니다. 같은 command를 자동
        // 재전송하지 않고 authoritative GET으로 수렴한다 (기존 409 race convergence 재사용).
        if (recovery === 'STATE_CONFLICT') {
          toast.add({
            type: TOAST_WARNING,
            description: '이미 상태가 바뀌었을 수 있어요. 최신 상태를 다시 확인할게요.',
          });
          await readDetail(token);
          return;
        }
        // DRIVER_ORDER_NOT_FOUND: authoritative absence/hiding. 이전 protected
        // order를 신뢰하지 않고 NOT_FOUND 의미로 수렴한다. 자동 resend 없음.
        if (recovery === 'NOT_FOUND') {
          hasOrderRef.current = false;
          setOrder(null);
          setReadError({
            kind: 'NOT_FOUND',
            message: '주문을 찾을 수 없어요',
          });
          setReadbackWarning(null);
          return;
        }
        // F/G: 403/409 STATE·AUTHORITY·NOT_FOUND 이외 4xx·5xx ACK-uncertain.
        // 같은 PATCH를 자동 재전송하지 않고 UNCERTAIN을 보존한 채 authoritative
        // GET으로 수렴한다. fresh GET 성공이 warning을 해소하기 전에는 fail-closed다.
        toast.add({
          type: TOAST_WARNING,
          description: STATUS_UNCERTAIN_CONVERGENCE_MESSAGE,
        });
        setReadbackWarning(STATUS_UNCERTAIN_READBACK_WARNING);
        settleUncertainReadback(await readDetail(token));
        return;
      }
      // B: 2xx이지만 malformed JSON 등으로 ACK 파싱 불가. 자동 resend 없이 GET 수렴한다.
      let result: { orderId?: unknown; status?: unknown };
      try {
        result = (await res.json()) as { orderId?: unknown; status?: unknown };
      } catch {
        if (!isCommandCurrent()) return;
        toast.add({
          type: TOAST_WARNING,
          description: STATUS_UNCERTAIN_CONVERGENCE_MESSAGE,
        });
        setReadbackWarning(STATUS_UNCERTAIN_READBACK_WARNING);
        settleUncertainReadback(await readDetail(token));
        return;
      }
      if (!isCommandCurrent()) return;
      // C: 2xx이지만 ACK orderId/status mismatch. 자동 resend 없이 GET 수렴한다.
      if (!isDriverOrderStatusAck(result, orderId, status)) {
        toast.add({
          type: TOAST_WARNING,
          description: STATUS_UNCERTAIN_CONVERGENCE_MESSAGE,
        });
        setReadbackWarning(STATUS_UNCERTAIN_READBACK_WARNING);
        settleUncertainReadback(await readDetail(token));
        return;
      }
      const isTerminal = status === 'DELIVERED' || status === 'HUB_ARRIVED';
      noteResume('saved');
      // ACK 성공 직후 local 합성 없이 authoritative GET으로 수렴한다. 자동 resend는 하지 않는다.
      try {
        const reread = await apiRead(`/driver/orders/${encodeURIComponent(orderId)}`, token);
        if (!isCommandCurrent()) return;
        if (!reread.ok) throw toDriverOrderReadError(reread.status);
        const fresh = (await reread.json()) as Order;
        if (!isCommandCurrent()) return;
        hasOrderRef.current = true;
        setOrder(fresh);
        setReadError(null);
        setReadbackWarning(null);
        // 정상 ACK 뒤 다시 읽어 요청한 상태가 확인됐을 때만 결과를 알린다(R-06). 불확실·충돌 경로는 위에서 끝났다.
        const successMessage = resolveDriverCommandSuccessMessage({
          requestedStatus: status,
          fromStatus,
          freshStatus: fresh.status,
          place: successPlace,
        });
        if (successMessage) toast.add({ description: successMessage });
      } catch (readbackCause: unknown) {
        if (!isCommandCurrent()) return;
        // readback 단계의 AUTH_ERROR·NOT_FOUND 역시 authority loss이므로 이전 order를 남기지 않는다.
        const readbackKind = (readbackCause as { kind?: unknown } | null)?.kind;
        if (readbackKind === 'AUTH_ERROR' || readbackKind === 'NOT_FOUND') {
          const message =
            readbackCause instanceof Error ? readbackCause.message : '주문을 찾을 수 없어요';
          hasOrderRef.current = false;
          setOrder(null);
          setReadError({
            kind: readbackKind as DriverOrderReadErrorKind,
            message,
          });
          setReadbackWarning(null);
          if (!isTerminal) return;
        } else if (isTerminal) {
          // terminal은 board가 fresh fetch하므로 navigation 계약을 유지한다.
        } else {
          const message = STATUS_APPLIED_READBACK_WARNING;
          setReadbackWarning(message);
          return;
        }
      }
      if (isTerminal) {
        if (!isCommandCurrent()) return;
        goToList('/board?tab=delivering');
      }
    } catch (cause: unknown) {
      // H: network/transport error·시간 초과 등 PATCH ACK-uncertain. 같은 PATCH를 자동 재전송하지
      // 않고 UNCERTAIN을 보존한 채 authoritative GET으로 수렴한다. same-command 재시도 유도 copy 금지.
      // 시간 초과는 서버가 상태를 저장한 뒤 알림 발송을 기다리는 중일 수 있어 이미 처리됐을 수 있다.
      if (!isCommandCurrent()) return;
      toast.add({
        type: TOAST_WARNING,
        description: isApiTimeoutError(cause)
          ? STATUS_TIMEOUT_CONVERGENCE_MESSAGE
          : STATUS_UNCERTAIN_CONVERGENCE_MESSAGE,
      });
      setReadbackWarning(STATUS_UNCERTAIN_READBACK_WARNING);
      settleUncertainReadback(await readDetail(token));
    } finally {
      // 모든 종료 경로에서 in-flight를 해제한다. 401/403 authority-clear return,
      // 409 convergence return, readback 분기 return, throw 모두 여기를 거친다.
      // 이전 command의 finally가 새 scope의 command/loading 상태를 덮지 않도록
      // 동일 generation + 동일 scope일 때만 해제한다.
      // biome-ignore lint/correctness/noUnsafeFinally: 지난 명령의 오류는 새 화면 상태로 올리지 않고 여기서 끝낸다.
      if (!isCommandCurrent()) return;
      inFlightRef.current = false;
      setLoading(false);
    }
  }

  // "상태 확인"(R-08): 조회(GET)만 하고 다시 읽은 결과를 자동 수렴과 같은 규칙으로 안내한다.
  // 읽기 실패·stale이면 안내 없이 경고를 그대로 둔다(fail-closed). 같은 요청은 다시 보내지 않는다.
  async function recheckUncertainStatus() {
    const token = session?.user.accessToken;
    if (!token) return;
    if (recheckingRef.current) return;
    recheckingRef.current = true;
    setRechecking(true);
    try {
      const requestedStatus = uncertainStatusRef.current;
      const scope = liveScopeRef.current;
      const readback = await readDetail(token);
      // 조회 사이 주문·로그인 범위가 바뀌었으면 지난 범위의 결과를 알리지 않는다.
      if (!requestedStatus || scope !== liveScopeRef.current) return;
      const notice = resolveDriverStatusReadbackNotice({ requestedStatus, readback });
      if (!notice) return;
      toast.add(readbackNoticeToast(notice));
      if (notice.goToList) goToList('/board?tab=delivering');
    } finally {
      recheckingRef.current = false;
      setRechecking(false);
    }
  }

  // 상세를 다시 읽는 동안에도(로그인 갱신 등) 촬영 화면과 찍은 사진을 그대로 둔다.
  if (photoOpen) {
    return (
      <PhotoCaptureScreen
        orderId={orderId}
        mode="round-direct"
        order={order}
        orderMissing={readError?.kind === 'NOT_FOUND'}
      />
    );
  }

  if (readLoading) {
    return (
      <div
        style={{
          minHeight: '100dvh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Spinner />
      </div>
    );
  }

  if (!order) {
    const isNotFound = readError?.kind !== 'AUTH_ERROR' && readError?.kind !== 'FETCH_ERROR';
    // 이 기기에서 같은 사용자가 방금 완료한 주문이면(완료 직후 뒤로가기) 완료 안내로 바꾼다(R-01).
    // 기억을 읽지 못하면 D-17 안내 그대로다.
    const notFoundScreen = resolveDriverOrderNotFoundScreen({
      recentlyCompleted:
        isNotFound && wasOrderRecentlyCompleted({ orderId, userId: session?.user.id }),
    });
    const message =
      readError?.kind === 'AUTH_ERROR'
        ? '로그인 정보를 다시 확인해 주세요.'
        : readError?.kind === 'FETCH_ERROR'
          ? '주문 정보를 불러오지 못했어요'
          : notFoundScreen.message;
    return (
      <div
        style={{
          minHeight: '100dvh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div className="flex flex-col items-center gap-3 px-4">
          <p
            className={cn(text, 'text-center')}
            style={{ color: 'var(--driver-text-muted)', ...keepWords }}
          >
            {message}
          </p>
          {/* 완료 사진이 아직 대기열에 있으면 여기서도 보인다(서버가 이미 완료해 조회가 404일 수 있다). */}
          {pendingPhotoNotice && <div className="w-full max-w-md">{pendingPhotoNotice}</div>}
          {isNotFound && (
            // 다른 기사가 맡았거나 끝난 주문은 다시 열어도 같으므로 목록으로 바꿔 보낸다(D-17).
            // 방금 완료한 주문이면 배송 중 탭으로 보낸다(R-01).
            <AppButton tone="soft" onClick={() => goToList(notFoundScreen.listHref)}>
              배송 목록으로
            </AppButton>
          )}
          {readError?.kind === 'FETCH_ERROR' && (
            <AppButton tone="soft" onClick={() => setReadKey((key) => key + 1)}>
              다시 시도
            </AppButton>
          )}
          {readError?.kind === 'AUTH_ERROR' && (
            // 같은 토큰으로 재조회해도 401/403이 반복되므로 세션을 정리하고 로그인으로 보낸다.
            <AppButton tone="soft" onClick={() => void signOut({ redirectTo: '/login' })}>
              다시 로그인
            </AppButton>
          )}
        </div>
      </div>
    );
  }

  const isDelivering = order.status === 'DELIVERING';
  const isPreparing = order.status === 'PREPARING';
  const isHeld = order.status === 'DELIVERY_HELD';
  const isHub = order.deliveryMethod === 'hub';
  // 소비자 이름은 넣지 않고 주소(거점은 거점 주소)만으로 외부 지도 링크를 만든다.
  const mapLink = buildOrderMapLink({
    deliveryMethod: order.deliveryMethod,
    // 상세 주소(동·호수)가 붙지 않은 기본 주소가 있으면 그것으로 검색한다.
    address: order.deliveryAddress?.address ?? order.address,
    hubName: order.hubName,
    hubAddress: order.hubAddress,
    // 배정 전 주문은 줄인 주소라 직배송 지도 링크를 숨긴다(buildOrderMapLink).
    assignedToMe: order.assignedToMe,
  });
  // 수거 대기 주문의 수거 장소(가게 이름·주소)와 가게 주소 지도 링크. 필드가 없으면 null이고 숨긴다.
  const pickup = readPickupPlace(order);
  // 목록 값으로 먼저 그린 주문은 회차 직배송으로 확인된 주문뿐이다(toListPreviewOrder).
  const isRoundDirect =
    order.listPreview === true ||
    (order.schemaVersion === 2 && Boolean(order.roundId) && order.deliveryMethod === 'direct');
  const paymentPresentation = getRedeliveryPaymentPresentation(order.redeliveryPayment);
  const deliveryStartAllowed = isDeliveryStartAllowed(order.redeliveryPayment);
  const itemLines = orderItemLines(order.items);
  // 서버가 반드시 허용하는 상태(본인 배정 DELIVERING)에서만 보류 진입을 노출한다.
  const holdEntryVisible = isDriverHoldEntryVisible({ status: order.status, isRoundDirect });
  // stale FETCH_ERROR 또는 readback 미확인 상태의 order는 최신 authoritative state가 아니다.
  // 위험 command 진입(상태 변경·사진 촬영·보류)은 fail-closed로 비활성화한다.
  const commandsAllowed = isDriverOrderCommandAllowed({
    hasOrder: !order.listPreview,
    readErrorKind: readError?.kind ?? null,
    hasReadbackWarning: readbackWarning !== null,
  });
  // 사진은 저장부터 하고 서버가 상태를 다시 확인하므로, 신호가 없어 최신 조회만 실패했으면 찍을 수 있다.
  const photoAllowed = isDriverPhotoEntryAllowed({
    readErrorKind: readError?.kind ?? null,
    hasReadbackWarning: readbackWarning !== null,
  });
  // 문 앞에서 가장 중요한 동·호수를 크게 쓴다. 거점은 거점 이름이 제목이고 주소가 보조다.
  const addressParts = readAddressParts(order);
  const headline = isHub
    ? {
        title: addressParts.detail ?? addressParts.base,
        context: addressParts.detail ? addressParts.base : null,
      }
    : addressHeadline(addressParts);
  // 단계마다 보이는 전화는 하나다(판매자: 수거 대기·거점 배송 중, 받는 분: 직배송 배송 중·보류). 노출 규칙은 API가 정한다.
  // 손님 쪽 이름은 같은 화면의 "받는 분 OOO"과 같게 "받는 분"으로 쓴다(2026-11-19 사용자 결정).
  const contact =
    isPreparing && order.sellerPhone
      ? { label: '판매자', phone: order.sellerPhone }
      : (isDelivering || isHeld) && !isHub && order.buyerPhone
        ? { label: '받는 분', phone: order.buyerPhone }
        : isDelivering && isHub && order.sellerPhone
          ? { label: '판매자', phone: order.sellerPhone }
          : null;
  const preparedAtStr = order.preparedAt
    ? new Date(order.preparedAt).toLocaleTimeString('ko-KR', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : '시간 미정';
  // 확인 창은 연 상태 그대로(수거 대기 → 시작, 보류 → 재개)이고 지금 보낼 수 있을 때만 연다.
  // 조회로 상태·결제·조회 신뢰도가 바뀌면 닫고 버린다(다시 조건이 맞아도 저절로 뜨지 않게).
  const confirmOpen =
    isDriverStatusConfirmCurrent(confirmKind, order.status) &&
    deliveryStartAllowed &&
    commandsAllowed;
  if (confirmKind !== null && !confirmOpen) setConfirmKind(null);
  const confirmContent = confirmKind
    ? buildDriverStatusConfirmContent({
        kind: confirmKind,
        address: addressParts,
        itemCount: driverOrderItemCount(order.items, order.quantity),
        assignedToMe: order.assignedToMe,
        nightNotice: isRoundDirect && isNightNoticeTime(Date.now()),
      })
    : null;
  const openStatusConfirm = (kind: DriverStatusConfirmKind) => {
    if (loading || !commandsAllowed || pendingPhoto !== null) return;
    setConfirmKind(kind);
  };
  // 앱 안 이전 기록이 있을 때만 브라우저 뒤로, 없으면(알림·메신저 링크로 바로 연 경우) 목록으로 바꿔 보낸다(D-16).
  const goBack = () => {
    if (insideList) {
      closeInPlace(driverDetailListHref(order.status));
      return;
    }
    if (resolveDriverDetailBackAction(readDriverDetailBackContext(window)) === 'back') {
      router.back();
      return;
    }
    goToList(driverDetailListHref(order.status));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100dvh' }}>
      {/* 머리: 뒤로 + 상태 칩 + 배송 방식. */}
      <header className="sticky top-0 z-10 flex items-center gap-2 bg-(--color-bg) px-4 py-1.5">
        <button
          type="button"
          onClick={goBack}
          className={backButton}
          style={{ color: 'var(--color-text)' }}
          aria-label="뒤로가기"
        >
          <svg
            width="24"
            height="24"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
            focusable="false"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M15 19l-7-7 7-7"
            />
          </svg>
        </button>
        <div className="flex flex-wrap items-center gap-2">
          {isPreparing && <p className={cn(chip, chipTone.preparing, 'm-0')}>수거 대기</p>}
          {isDelivering && <p className={cn(chip, chipTone.delivering, 'm-0')}>배송 중</p>}
          {isHeld && <p className={cn(chip, chipTone.held, 'm-0')}>배송 보류</p>}
          <p className={text} style={mutedText}>
            {METHOD_LABEL[order.deliveryMethod] ?? order.deliveryMethod}
          </p>
          {isPreparing && (
            <p className={text} style={mutedText}>
              · 수거 {preparedAtStr}
            </p>
          )}
        </div>
      </header>

      {/* 본문 */}
      <main className="flex-1 px-3.5 pt-1.5 pb-6">
        <div className="flex flex-col gap-3">
          {readRefreshing && (
            <p className={text} style={mutedText}>
              최신 정보를 확인하고 있어요…
            </p>
          )}
          {/* 응답 불확실(readbackWarning)이면 조회 실패 면을 따로 띄우지 않고 한 면·한 버튼으로 합친다(D-14).
              버튼은 조회(GET)만 하며 같은 요청을 다시 보내지 않는다. 위험 버튼은 commandsAllowed로 계속 꺼져 있다. */}
          {readbackWarning ? (
            <ProblemPanel>
              <p className={text} style={problemText}>
                {readbackWarning}
              </p>
              <AppButton
                tone="soft"
                loading={rechecking}
                disabled={rechecking}
                onClick={() => void recheckUncertainStatus()}
              >
                상태 확인
              </AppButton>
            </ProblemPanel>
          ) : (
            readError && (
              <ProblemPanel>
                <p className={text} style={problemText}>
                  {order.listPreview
                    ? LIST_PREVIEW_MESSAGE
                    : `${readError.message} (이전 정보 표시 중)`}
                </p>
                {readError.kind === 'FETCH_ERROR' && (
                  <AppButton tone="soft" onClick={() => setReadKey((key) => key + 1)}>
                    다시 확인
                  </AppButton>
                )}
              </ProblemPanel>
            )
          )}

          {pendingPhotoNotice}

          {/* 수거 대기에서는 먼저 들를 수거 장소를 배송지보다 위에 둔다. */}
          {pickup && (
            <div className={cn(card, 'flex flex-col gap-3 p-[18px]')}>
              {/* "수거: 가게 이름 · 주소" 한 줄은 목록 행과 같은 글자이고 회차 E2E가 이 글자로 찾는 계약이다. */}
              <p
                className={text}
                style={{
                  fontWeight: 'var(--fw-bold)',
                  color: 'var(--color-text)',
                  wordBreak: 'keep-all',
                  overflowWrap: 'anywhere',
                  // 번지 같은 짧은 낱말 하나만 다음 줄로 넘어가지 않게 줄 끝을 고르게 맞춘다.
                  textWrap: 'pretty',
                }}
              >
                {pickup.label}
              </p>
              {pickup.mapHref && (
                <a
                  href={pickup.mapHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={actionButton}
                  style={actionButtonStyle}
                >
                  카카오맵에서 수거지 보기
                </a>
              )}
            </div>
          )}

          {/* 배송지 카드: 동·호수(없으면 도로명·번지)가 화면에서 가장 크고, 바로 아래에 전화·지도 버튼을 둔다. */}
          <div className={cn(card, 'flex flex-col gap-3.5 p-[18px]')}>
            <div className="flex flex-col gap-1">
              <p className={text} style={{ ...mutedText, ...keepWords }}>
                {headline.context ?? (isHub ? '거점' : '배송지')}
              </p>
              <h1
                className="m-0 leading-[1.2] font-extrabold tracking-[-0.03em] text-(--color-text) tabular-nums"
                style={{ fontSize: headlineFontSize(headline.title), ...keepWords }}
              >
                {headline.title}
              </h1>
              {/* 배정 전 주문은 API가 받는 분 이름·상세 주소를 싣지 않고 동 단위 지역만 준다(2026-12-02 사용자 결정). */}
              <p className={text} style={{ ...mutedText, ...keepWords }}>
                {isPreAssignmentOrder(order)
                  ? preAssignmentNote(order)
                  : `받는 분 ${order.buyerName ?? '-'}`}
              </p>
              {contact && (
                <p className={text} style={{ ...mutedText, fontVariantNumeric: 'tabular-nums' }}>
                  {contact.label} {contact.phone}
                </p>
              )}
            </div>
            {(contact || mapLink) && (
              <div className="flex gap-2.5">
                {contact && (
                  <a
                    href={`tel:${contact.phone}`}
                    className={actionButton}
                    style={actionButtonStyle}
                  >
                    <PhoneIcon />
                    <span className="[text-wrap:balance]">{contact.label}에게 전화</span>
                  </a>
                )}
                {mapLink && (
                  <a
                    href={mapLink.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={actionButton}
                    style={actionButtonStyle}
                  >
                    <span className="[text-wrap:balance]">
                      카카오맵에서 {mapLink.kind === 'route' ? '길찾기' : '주소 보기'}
                    </span>
                  </a>
                )}
              </div>
            )}
          </div>

          {/* 건넬 상품과 개수 */}
          <div className={cn(card, 'flex flex-col gap-1 p-[18px]')}>
            <p className={text} style={mutedText}>
              건넬 상품
            </p>
            {itemLines ? (
              <ItemLines lines={itemLines} />
            ) : (
              <ItemLines lines={[orderItemsLabel(order.productName, order.quantity)]} />
            )}
          </div>

          {order.requestNote?.trim() && (
            <div className="flex flex-col gap-1 rounded-[var(--radius)] bg-(--driver-note) p-[18px] text-(--driver-note-ink)">
              <p className={text} style={{ fontSize: 'var(--font-size-sm)' }}>
                요청사항
              </p>
              <p
                className={text}
                style={{
                  fontWeight: 'var(--fw-bold)',
                  whiteSpace: 'pre-wrap',
                  ...keepWords,
                }}
              >
                {order.requestNote.trim()}
              </p>
            </div>
          )}

          {isHeld && order.deliveryHold && <DeliveryHoldCard hold={order.deliveryHold} />}

          {paymentPresentation && (
            <div
              className={cn(
                'flex flex-col gap-1 rounded-[var(--radius)] p-[18px]',
                paymentPresentation.color === 'red'
                  ? 'bg-(--color-danger-surface) text-(--driver-danger-ink)'
                  : 'bg-card text-(--color-text)',
              )}
            >
              <p
                className={cn(text, 'flex items-center gap-1.5')}
                style={{ fontWeight: 'var(--fw-bold)' }}
              >
                <span
                  aria-hidden="true"
                  className="block size-2 rounded-full"
                  style={{
                    backgroundColor:
                      paymentPresentation.color === 'red'
                        ? 'var(--color-danger)'
                        : 'var(--color-text)',
                  }}
                />
                {paymentPresentation.label}
              </p>
              <p className={text} style={{ fontSize: 'var(--font-size-sm)', ...keepWords }}>
                {/* 제목이 이미 "재배송비 …"이면 같은 말을 되풀이하지 않는다. "운영 확인 필요"처럼 제목에 없을 때만 붙인다. */}
                {paymentPresentation.label.startsWith('재배송비')
                  ? paymentPresentation.description
                  : `재배송비 결제 · ${paymentPresentation.description}`}
              </p>
              {paymentPresentation.needsOps && (
                // 운영 확인이 필요한 결제 상태는 기사가 풀 수 없으므로 운영팀 전화로 바로 잇는다(D-18).
                <a
                  href={DRIVER_OPS_CONTACT.phoneHref}
                  className={cn(actionButton, 'mt-1.5')}
                  style={actionButtonStyle}
                >
                  <PhoneIcon />
                  {DRIVER_OPS_CONTACT.label}에 전화
                </a>
              )}
            </div>
          )}

          {/* 배송 보류 같은 드문 작업은 고정된 주요 버튼에서 떨어진 본문 끝 글자 버튼에서 확인 창과 함께 연다. */}
          {holdEntryVisible && (
            <button
              type="button"
              className="mt-1 mb-2 min-h-11 cursor-pointer appearance-none self-center border-0 bg-transparent px-3 py-0 text-base font-bold text-(--color-text) underline underline-offset-4 disabled:cursor-not-allowed disabled:text-(--driver-text-muted)"
              // 이 주문의 완료 사진이 대기열에 있으면 보류하지 않는다. 서버에서 이미 완료됐을 수 있고,
              // 보류하면 대기 중인 사진이 상태 충돌로 멈춘다. 멈춘 항목은 "확인했어요"로 지운 뒤 보류할 수 있다.
              disabled={loading || !commandsAllowed || pendingPhoto !== null}
              onClick={() => setHoldOpened(true)}
            >
              배송 못 함 · 보류하기
            </button>
          )}
        </div>
      </main>

      {/* 주요 행동 하나만 엄지 영역에 고정: 높이 64px·화면 폭 전체, 위쪽은 가는 선. */}
      {(isHeld && isRoundDirect) ||
      ((isPreparing || isDelivering) && isRoundDirect) ||
      (isPreparing && !isRoundDirect) ||
      (isDelivering && !isRoundDirect) ? (
        <div className={actionBar}>
          {/* 상품 파손 보류는 다시 배송하지 않는다. 재개 버튼 대신 가게로 돌려줄 것을 안내한다. */}
          {isHeld && isRoundDirect && !isDriverHoldResumable(order.deliveryHold) && (
            <p
              className={text}
              style={{ fontWeight: 'var(--fw-bold)', color: 'var(--color-danger)', ...keepWords }}
              data-testid="driver-non-redeliverable-hold"
            >
              {DRIVER_NON_REDELIVERABLE_HOLD_MESSAGE}
            </p>
          )}
          {isHeld &&
            isRoundDirect &&
            isDriverHoldResumable(order.deliveryHold) &&
            (deliveryStartAllowed ? (
              <AppButton
                fullWidth
                size="xl"
                loading={loading}
                // 이 주문의 예전 배송 사진이 대기열에 있으면 다시 배송을 시작하지 않는다. 그 사진이 새 배송을
                // 완료하지 않도록, 멈춘 항목을 "확인했어요"로 지운 뒤 시작할 수 있다.
                disabled={loading || !commandsAllowed || pendingPhoto !== null}
                onClick={() => openStatusConfirm('RESUME')}
              >
                배송 재개
              </AppButton>
            ) : (
              <AppButton fullWidth size="xl" tone="gray" disabled>
                {paymentPresentation?.label ?? '배송 재개 불가'}
              </AppButton>
            ))}
          {isPreparing &&
            isRoundDirect &&
            (deliveryStartAllowed ? (
              <AppButton
                fullWidth
                size="xl"
                loading={loading}
                // 이 주문의 예전 배송 사진이 대기열에 있으면 다시 배송을 시작하지 않는다. 그 사진이 새 배송을
                // 완료하지 않도록, 멈춘 항목을 "확인했어요"로 지운 뒤 시작할 수 있다.
                disabled={loading || !commandsAllowed || pendingPhoto !== null}
                onClick={() => openStatusConfirm('START')}
              >
                수거 완료 / 배송 시작
              </AppButton>
            ) : (
              <AppButton fullWidth size="xl" tone="gray" disabled>
                {paymentPresentation?.label ?? '배송 시작 불가'}
              </AppButton>
            ))}
          {isDelivering && isRoundDirect && (
            <AppButton
              fullWidth
              size="xl"
              loading={loading}
              leftSection={<CameraIcon />}
              // 이 주문의 사진이 대기열에 있으면 새로 찍지 않는다(같은 키·같은 사진만 다시 보낸다).
              disabled={!photoAllowed || pendingPhoto !== null}
              onClick={() => pushInPlace(openPhotoHref(window.location.href))}
            >
              도착 사진 찍고 완료
            </AppButton>
          )}
          {isPreparing &&
            !isRoundDirect &&
            (deliveryStartAllowed ? (
              <AppButton
                fullWidth
                size="xl"
                loading={loading}
                // 이 주문의 예전 배송 사진이 대기열에 있으면 다시 배송을 시작하지 않는다. 그 사진이 새 배송을
                // 완료하지 않도록, 멈춘 항목을 "확인했어요"로 지운 뒤 시작할 수 있다.
                disabled={loading || !commandsAllowed || pendingPhoto !== null}
                onClick={() => openStatusConfirm('START')}
              >
                수거 완료 / 배송 시작
              </AppButton>
            ) : (
              <AppButton fullWidth size="xl" tone="gray" disabled>
                {paymentPresentation?.label ?? '배송 시작 불가'}
              </AppButton>
            ))}
          {isDelivering && !isHub && !isRoundDirect && (
            <AppButton
              fullWidth
              size="xl"
              loading={loading}
              disabled={loading || !commandsAllowed}
              onClick={() => updateStatus('DELIVERED')}
            >
              배송 완료
            </AppButton>
          )}
          {isDelivering && isHub && (
            <AppButton
              fullWidth
              size="xl"
              loading={loading}
              disabled={!commandsAllowed}
              onClick={() => router.push(`/board/${encodeURIComponent(orderId)}/photo`)}
            >
              거점 도착
            </AppButton>
          )}
        </div>
      ) : null}

      <StatusConfirmDialog
        opened={confirmOpen}
        content={confirmContent}
        confirmDisabled={loading || !commandsAllowed}
        onClose={() => setConfirmKind(null)}
        onConfirm={() => {
          // 창을 먼저 닫고 기존 updateStatus에 맡긴다. in-flight·불확실 수렴·scope 가드는 그대로다.
          setConfirmKind(null);
          void updateStatus('DELIVERING');
        }}
      />

      {isRoundDirect && (
        <DeliveryHoldModal
          opened={holdOpened}
          loading={loading}
          orderId={orderId}
          storeId={order.storeId}
          orderStatus={order.status}
          statusRead={readRefreshing ? 'reading' : commandsAllowed ? 'known' : 'failed'}
          onClose={() => setHoldOpened(false)}
          onLoading={setLoading}
          onHold={(step, at) => {
            if (session?.user.id) markSheetHold(session.user.id, orderId, step, at);
          }}
          onSaved={() => {
            const token = session?.user.accessToken;
            if (!token) return;
            // 보류 ACK 뒤 다시 읽어 보류 상태가 확인됐을 때만 결과를 알린다(R-06). stale·조회 실패면 알리지 않는다.
            const fromStatus = order.status;
            void readDetail(token).then((readback) => {
              if (readback.kind !== 'order') return;
              const successMessage = resolveDriverCommandSuccessMessage({
                requestedStatus: 'DELIVERY_HELD',
                fromStatus,
                freshStatus: readback.status,
              });
              if (successMessage) toast.add({ description: successMessage });
            });
          }}
          onConvergence={() => {
            const token = session?.user.accessToken;
            if (token) void readDetail(token);
          }}
          onUncertainConvergence={() => {
            // HOLD ACK-uncertain: 같은 HOLD를 자동 재전송하지 않고 parent authoritative GET으로
            // 수렴한다. fresh GET 성공이 warning을 해소하기 전에는 fail-closed로 같은 HOLD와
            // 다른 위험 command를 차단하고, manual recovery는 GET(상태 다시 확인)이다.
            // 보류되지 않은 것이 확인되면 적은 내용이 남아 있다고 알려 다시 열어 저장하게 한다.
            uncertainStatusRef.current = 'DELIVERY_HELD';
            setReadbackWarning(HOLD_UNCERTAIN_READBACK_WARNING);
            const token = session?.user.accessToken;
            if (!token) return;
            void readDetail(token).then((readback) => {
              const result = resolveDriverStatusCommandReadback({
                requestedStatus: 'DELIVERY_HELD',
                readback,
              });
              if (result === 'NOT_APPLIED') {
                toast.add({ type: TOAST_WARNING, description: HOLD_NOT_SAVED_MESSAGE });
              }
            });
          }}
          onAuthorityLoss={() => {
            // HOLD 401 / 403 + AUTHORITY_DENIED: modal 내부 표시에 그치지 않고
            // parent가 protected order/PII를 즉시 제거하고 AUTH_ERROR로 수렴하며
            // modal을 reset/close한다. 같은 hold 자동 resend 금지.
            hasOrderRef.current = false;
            setOrder(null);
            setReadError({
              kind: 'AUTH_ERROR',
              message: '로그인 정보를 다시 확인해 주세요.',
            });
            setReadbackWarning(null);
            setHoldOpened(false);
          }}
          onNotFound={() => {
            // HOLD DRIVER_ORDER_NOT_FOUND: authoritative absence/hiding.
            // 이전 protected order를 신뢰하지 않고 NOT_FOUND 의미로 수렴한다.
            hasOrderRef.current = false;
            setOrder(null);
            setReadError({
              kind: 'NOT_FOUND',
              message: '주문을 찾을 수 없어요',
            });
            setReadbackWarning(null);
            setHoldOpened(false);
          }}
        />
      )}
    </div>
  );
}

/** 제목에 쓰는 기본 주소와 동·호수. 거점은 거점 주소와 거점 이름이다. 나눌 수 없으면 detail은 null이다. */
function readAddressParts(order: Order): { base: string; detail: string | null } {
  if (order.deliveryMethod === 'hub') {
    return { base: order.hubAddress ?? '-', detail: order.hubName ?? null };
  }
  return (
    splitDeliveryAddress(order.address, order.deliveryAddress?.address) ?? {
      base: '-',
      detail: null,
    }
  );
}

/** 불확실 수렴 결과 안내의 토스트 값. 경고는 TOAST_WARNING으로 그린다. */
function readbackNoticeToast(notice: DriverStatusReadbackNotice) {
  return notice.tone === 'warning'
    ? { type: TOAST_WARNING, description: notice.message }
    : { description: notice.message };
}

function DeliveryHoldCard({ hold }: { hold: DeliveryHold }) {
  const fee =
    typeof hold.redeliveryFee === 'number' && hold.redeliveryFee > 0
      ? `${hold.redeliveryFee.toLocaleString('ko-KR')}원`
      : '없음';
  return (
    <ProblemPanel>
      <p className={cn(sectionTitle, 'text-inherit')}>배송 보류 내용</p>
      <InfoRow label="보류 유형" value={HOLD_REASON_LABEL[hold.reasonCode]} />
      <InfoRow label="손님에게 보인 사유" value={hold.reasonMessage} />
      <InfoRow label="책임" value={hold.customerResponsible ? '고객 책임' : '판매자 책임'} />
      <InfoRow label="재배송비" value={fee} />
      {hold.nextContactAt && (
        <InfoRow label="다음 연락" value={formatSchedule(hold.nextContactAt)} />
      )}
      {hold.nextDeliveryAt && (
        <InfoRow label="새 배송 예정" value={formatSchedule(hold.nextDeliveryAt)} />
      )}
    </ProblemPanel>
  );
}

function formatSchedule(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('ko-KR', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// 한국어 글이 낱말 중간에서 줄을 바꾸지 않게 한다(R-09). 긴 주소·낱말만 아무 데서나 끊는다.
const keepWords = { wordBreak: 'keep-all', overflowWrap: 'anywhere' } as const;
const mutedText = { fontSize: 'var(--font-size-sm)', color: 'var(--driver-text-muted)' } as const;
const problemText = {
  fontSize: 'var(--font-size-sm)',
  fontWeight: 'var(--fw-bold)',
  color: 'inherit',
  ...keepWords,
} as const;
const actionButton =
  'flex min-h-[54px] min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[16px] px-3 py-1.5 text-center no-underline';
const actionButtonStyle = {
  backgroundColor: 'var(--driver-soft)',
  color: 'var(--driver-soft-ink)',
  fontSize: 'var(--font-size-md)',
  fontWeight: 'var(--fw-bold)',
  lineHeight: 1.3,
  // 좁은 폭(360px)에서 "주소 보기"가 글자 단위로 끊기지 않게 단어 단위로 줄을 바꾼다.
  wordBreak: 'keep-all',
} as const;

/** 문제 상태 면: 연한 빨강 면 + 진한 글자. */
function ProblemPanel({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-stretch gap-2.5 rounded-[var(--radius)] bg-(--color-danger-surface) p-[18px] text-(--driver-danger-ink)">
      {children}
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <p className={text} style={{ fontSize: 'var(--font-size-sm)', ...keepWords }}>
        {label}
      </p>{' '}
      {/* 손님에게 보인 사유처럼 긴 값이 낱말 중간에서 줄을 바꾸지 않게 한다(R-09). */}
      <p
        className={cn(text, 'text-right')}
        style={{
          fontWeight: 'var(--fw-bold)',
          maxWidth: '60%',
          ...keepWords,
        }}
      >
        {value}
      </p>
    </div>
  );
}

// 건넬 상품: 상품마다 한 줄, 20px 굵게.
function ItemLines({ lines }: { lines: string[] }) {
  return (
    <div className="flex flex-col">
      {lines.map((line, index) => (
        <p
          // biome-ignore lint/suspicious/noArrayIndexKey: 줄은 받은 순서 그대로 고정 — reorder 없음
          key={index}
          className={text}
          style={{
            fontSize: 'var(--font-size-xl)',
            fontWeight: 'var(--fw-bold)',
            lineHeight: 1.4,
            color: 'var(--color-text)',
            fontVariantNumeric: 'tabular-nums',
            ...keepWords,
          }}
        >
          {line}
        </p>
      ))}
    </div>
  );
}

function PhoneIcon() {
  return (
    <svg
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className="shrink-0"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z"
      />
    </svg>
  );
}

function CameraIcon() {
  return (
    <svg
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className="size-6 shrink-0"
    >
      <path d="M4 8h3l2-3h6l2 3h3a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1z" />
      <circle cx="12" cy="13.5" r="3.5" />
    </svg>
  );
}
