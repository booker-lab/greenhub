'use client';

import { apiPathSegment, isSafeApiPathSegment, readRouteParam } from '@greenhub/shared';
import { cn } from '@greenhub/ui/lib/utils';
import Image from 'next/image';
import { useSession } from 'next-auth/react';
import { type ChangeEvent, useCallback, useEffect, useRef, useState } from 'react';
import { AppButton } from '@/components/app-button';
import { text } from '@/components/look';
import { Spinner } from '@/components/spinner';
import { useRevalidateOnReturn } from '@/hooks/useRevalidateOnReturn';
import { apiFetch, apiRead } from '@/lib/api';
import { randomUuid } from '@/lib/random-uuid';
import {
  readDriverDetailBackContext,
  resolveDriverDetailBackAction,
  resolveDriverOrderNotFoundScreen,
} from '../../_lib/driver-order-detail';
import { closeInPlace, useAppRouter, useGoToList } from '../../_lib/in-place-navigation';
import { closePhotoHref } from '../../_lib/in-place-path';
import { wasOrderRecentlyCompleted } from '../../_lib/recent-completion';
import { uploadLegacyHubPhoto } from './legacy-hub-photo';
import {
  dismissPendingPhoto,
  enqueuePendingPhoto,
  isPendingPhotoMemoryOnly,
  runPendingPhotoNow,
  subscribePendingPhotoCompleted,
  usePendingPhotos,
} from './pending-photo-client';
import {
  createPendingPhotoEntry,
  PENDING_PHOTO_MESSAGES,
  type PendingPhotoSummary,
  pendingPhotoBadgeKind,
  pendingPhotoStatusMessage,
} from './pending-photo-policy';
import {
  type DecodedPhoto,
  encodeDeliveryJpeg,
  loadImageSource,
  PhotoEncodeError,
} from './photo-encode';
import {
  type PhotoOrderSummary,
  photoOrderSummaryLine,
  readPhotoOrderSummary,
} from './photo-order-summary';
import {
  holdKnownAtCapture,
  type KnownHold,
  photoBlockedMessage,
  photoEncodeFailureMessage,
  photoFileCapturedAt,
  readDriverOrderHoldAt,
  readDriverOrderStatus,
  readDriverOrderStoreId,
  shouldOpenCameraOnArrival,
} from './photo-upload-policy';

type PhotoMode = 'legacy' | 'round-direct';

type PhotoCaptureProps = {
  orderId: string;
  mode: PhotoMode;
};

type PhotoCaptureScreenProps = PhotoCaptureProps & {
  /**
   * 주문 상세 안에서 열었을 때 상세가 읽은 주문. 이 화면은 주문을 따로 조회하지 않는다. 상세가 다시 읽는
   * 중이면 null이다. 주소로 바로 연 화면이면 undefined이고 스스로 한 번 조회한다.
   */
  order?: unknown;
  /** 상세 조회가 "없는 주문"(404: 끝났거나 다른 기사가 맡음)으로 끝났는가. */
  orderMissing?: boolean;
  /**
   * 신호가 없어 로그인을 확인하지 못한 배송표에서 열었을 때, 배송표를 받은 기사 ID. 찍은 사진을 이 기사의 대기열에
   * 저장하고, 같은 기사의 로그인이 확인되면 올린다. 로그인이 있으면 쓰지 않는다.
   */
  savedUserId?: string;
};

// 다크 모드(D5): 촬영 화면은 두 구성 모두 검정 바탕(#000)이므로 그 위 글자·셔터 면은 흰색으로 고정한다(--color-bg는 어둠에서 어두워진다).
const CAMERA_ON = '#ffffff';
// 검정 바탕 위 문제 글자. 밝은 화면의 --color-danger는 검정 위에서 읽히지 않아 어두운 화면 값으로 고정한다.
const CAMERA_DANGER = '#ff7366';

const INVALID_ORDER_ADDRESS_MESSAGE =
  '주문 주소가 올바르지 않아요. 배송 목록에서 주문을 다시 선택해 주세요.';
// 명령을 보내기 전에 실패하므로 같은 사진으로 다시 시도해도 안전하다.
const ORDER_STORE_UNKNOWN_MESSAGE =
  '주문 정보를 확인하지 못해 사진을 올리지 않았어요. 잠시 뒤 다시 시도하거나 주문 화면에서 확인해 주세요.';
// 휴대폰 저장소도 앱 메모리도 쓰지 못한 드문 경우다. 사진은 화면에 남아 있어 다시 누를 수 있다.
const PHOTO_QUEUE_FAILED_MESSAGE = '사진을 저장하지 못했어요. 다시 눌러 주세요.';
// 받는 형식은 JPEG 그대로다(2026-11-08 결정). 형식 이름 대신 바로 할 일을 안내한다.
const NON_JPEG_PHOTO_MESSAGE =
  "이 사진 형식은 올릴 수 없어요. '카메라 촬영'이나 '카메라 앱으로 찍기'로 새로 찍어 주세요.";

function encodeErrorMessage(cause: unknown): string {
  return photoEncodeFailureMessage(
    cause instanceof PhotoEncodeError ? cause.reason : 'ENCODE_FAILED',
  );
}

function stopMediaStream(mediaStream: MediaStream | null) {
  mediaStream?.getTracks().forEach((track) => {
    track.stop();
  });
}

/** 사진 하나에 묶는 촬영 때 정보. */
type CaptureMark = { capturedAt: number; holdAt: string | null | undefined };

type LoadedPhotoOrder = {
  /** 안내 줄용 주소·받는 분. */
  summary: PhotoOrderSummary | null;
  /** 그때의 보류 표시. 모르면 undefined. */
  holdAt: string | null | undefined;
  storeId: string | null;
  status: string | null;
};

function toLoadedPhotoOrder(payload: unknown, orderId: string): LoadedPhotoOrder {
  return {
    summary: readPhotoOrderSummary(payload, orderId),
    holdAt: readDriverOrderHoldAt(payload, orderId),
    storeId: readDriverOrderStoreId(payload, orderId),
    status: readDriverOrderStatus(payload, orderId),
  };
}

// 주소로 바로 연 촬영 화면이 읽는 주문. 없는 주문(404)이면 'missing', 읽지 못하면 null이고 화면은 안내 줄만 숨긴다.
async function fetchPhotoOrder(
  orderId: string,
  token: string,
  signal: AbortSignal,
): Promise<LoadedPhotoOrder | 'missing' | null> {
  try {
    const response = await apiRead(`/driver/orders/${encodeURIComponent(orderId)}`, token, {
      signal,
    });
    if (response.status === 404) return 'missing';
    return response.ok ? toLoadedPhotoOrder(await response.json(), orderId) : null;
  } catch {
    return null;
  }
}

export default function PhotoCapture({ orderId: rawOrderId, mode }: PhotoCaptureProps) {
  const router = useAppRouter();
  // 경로 파라미터는 형식을 검사한 원래 ID로 읽는다. 맞지 않으면 촬영·업로드 화면을 열지 않는다.
  const orderId = readRouteParam(rawOrderId);
  if (!orderId) {
    return (
      <div
        style={{
          minHeight: '100dvh',
          backgroundColor: '#000',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 16,
          padding: 24,
        }}
      >
        <p
          className={cn(text, 'text-center')}
          style={{ color: CAMERA_ON, fontSize: 'var(--font-size-sm)', wordBreak: 'keep-all' }}
        >
          {INVALID_ORDER_ADDRESS_MESSAGE}
        </p>
        <AppButton onClick={() => router.replace('/board')} tone="white" size="md">
          배송 목록으로
        </AppButton>
      </div>
    );
  }
  return <PhotoCaptureScreen key={orderId} orderId={orderId} mode={mode} />;
}

export function PhotoCaptureScreen({
  orderId,
  mode,
  order,
  orderMissing = false,
  savedUserId,
}: PhotoCaptureScreenProps) {
  const insideDetail = order !== undefined;
  const isRoundDirect = mode === 'round-direct';
  const { data: session } = useSession();
  // 새로고침·직접 진입 등으로 세션을 다시 받는 동안에는 완료 버튼을 막는다
  // (세션 없이 누르면 업로드가 조용히 무시되어 화면에 머문다).
  const sessionReady = Boolean(session?.user?.accessToken || savedUserId);
  const accessToken = session?.user?.accessToken;
  const router = useAppRouter();
  const goToList = useGoToList();
  const videoRef = useRef<HTMLVideoElement>(null);
  const cameraAppInputRef = useRef<HTMLInputElement>(null);
  const albumInputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraRequestRef = useRef(0);
  // 이 화면에서 카메라를 켰거나 사진을 고르기 시작했는가. 자동으로는 한 번만 켠다.
  const cameraUsedRef = useRef(false);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [frameReady, setFrameReady] = useState(false);
  const [captured, setCaptured] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [uploading, setUploading] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState('');
  const preparingRef = useRef(false);
  // 화면을 열 때 읽은 판매자 ID와 주문 보류 표시(deliveryHoldAt). 읽지 못했으면 null·undefined이고,
  // 대기열 실행기가 보내기 전에 확인한다.
  const loadedStoreIdRef = useRef<string | null>(null);
  const knownHoldRef = useRef<KnownHold>({ holdAt: undefined, readAt: 0 });
  // 이 사진을 찍은 때와 그때 알던 보류 표시. 서버는 이 표시와 지금 보류 표시가 다르면(촬영 뒤 보류 → 다시 배송 중)
  // 예전 사진을 거절하고, 표시를 몰랐으면 대기열 실행기가 찍은 때로 가린다.
  const captureMarkRef = useRef<CaptureMark>({ capturedAt: 0, holdAt: undefined });
  const uploadInFlightRef = useRef(false);
  // 사진 업로드 대기열(회차 직배송만). 이 주문의 항목이 있으면 재촬영을 막고 상태와 "지금 올리기"를 보인다.
  const userId = session?.user?.id ?? savedUserId ?? null;
  const pendingPhotos = usePendingPhotos(isRoundDirect ? userId : null);
  const pendingEntry = pendingPhotos.entries.find((entry) => entry.orderId === orderId) ?? null;
  // 방금 대기열에 넣었는가: 저장소를 다시 읽기 전에도 안내를 바로 보인다.
  const [queuedNow, setQueuedNow] = useState(false);
  const [pendingNote, setPendingNote] = useState('');
  const [pendingRunning, setPendingRunning] = useState(false);
  const showPendingPanel = isRoundDirect && (pendingEntry !== null || queuedNow);
  // 촬영 화면 제목 아래 "어느 집" 안내(회차 직배송만). 읽지 못하면 null이고 안내 줄만 숨긴다.
  const [orderSummary, setOrderSummary] = useState<PhotoOrderSummary | null>(null);
  const [orderStatus, setOrderStatus] = useState<string | null>(null);
  const [loadedMissing, setLoadedMissing] = useState(false);
  const [readKey, setReadKey] = useState(0);

  // 읽지 못한 값은 앞서 읽은 값을 지우지 않는다. 판매자 ID·보류 표시를 끝내 모르면 대기열 실행기가 보내기 전에 읽는다.
  const applyLoadedOrder = useCallback((loaded: LoadedPhotoOrder) => {
    if (loaded.storeId !== null) loadedStoreIdRef.current = loaded.storeId;
    if (loaded.holdAt !== undefined && loaded.holdAt !== knownHoldRef.current.holdAt) {
      knownHoldRef.current = { holdAt: loaded.holdAt, readAt: Date.now() };
    }
    if (loaded.summary) setOrderSummary(loaded.summary);
    if (loaded.status !== null) setOrderStatus(loaded.status);
  }, []);

  // 주문 상세 안에서 열었으면 상세가 읽은 주문을 쓴다(상세가 새로 읽을 때마다 다시 받는다).
  useEffect(() => {
    if (order !== undefined && order !== null) applyLoadedOrder(toLoadedPhotoOrder(order, orderId));
  }, [order, orderId, applyLoadedOrder]);

  // 주소로 바로 열었으면 기사 주문 조회로 주소·받는 분·상태를 읽고, 다른 앱에 다녀오면 다시 읽는다.
  // 상세 안에서는 상세가 같은 때 다시 읽는다.
  // biome-ignore lint/correctness/useExhaustiveDependencies: readKey는 돌아왔을 때 다시 읽게 하는 신호다
  useEffect(() => {
    if (insideDetail || !isRoundDirect || !accessToken) return;
    const controller = new AbortController();
    void fetchPhotoOrder(orderId, accessToken, controller.signal).then((loaded) => {
      if (controller.signal.aborted || !loaded) return;
      setLoadedMissing(loaded === 'missing');
      if (loaded !== 'missing') applyLoadedOrder(loaded);
    });
    return () => controller.abort();
  }, [insideDetail, isRoundDirect, accessToken, orderId, applyLoadedOrder, readKey]);
  useRevalidateOnReturn(() => setReadKey((key) => key + 1));

  // 촬영 뒤 보류로 거절된 사진이면 그때 알던 보류 표시도 옛것이다. 잊고 주문을 다시 읽어, 이 화면에서 바로 다시 찍은
  // 사진이 같은 까닭으로 또 거절되지 않게 한다. 다시 읽지 못했으면 대기열 실행기가 보내기 전에 확인한다.
  const rejectedByHold = pendingEntry?.lastFailure === 'STALE_HOLD';
  const rejectedHoldAt = pendingEntry?.expectedHoldAt;
  useEffect(() => {
    if (!rejectedByHold) return;
    if (knownHoldRef.current.holdAt === rejectedHoldAt) {
      knownHoldRef.current = { holdAt: undefined, readAt: 0 };
    }
    setReadKey((key) => key + 1);
  }, [rejectedByHold, rejectedHoldAt]);

  // 배송 중이 아니면(판매자가 보류함 등) 문 앞에 두고 찍기 전에 까닭을 보인다. 찍어 둔 사진은 그대로 둔다.
  let blockedMessage: string | null = null;
  if (isRoundDirect && !showPendingPanel) {
    blockedMessage =
      orderMissing || loadedMissing
        ? resolveDriverOrderNotFoundScreen({
            recentlyCompleted: wasOrderRecentlyCompleted({ orderId, userId }),
          }).message
        : photoBlockedMessage(orderStatus);
  }
  const cameraClosed = showPendingPanel || blockedMessage !== null;

  useEffect(() => {
    if (!stream) {
      setFrameReady(false);
      return;
    }

    const video = videoRef.current;
    if (!video) return;

    let active = true;
    const updateFrameReadiness = () => {
      if (!active) return;
      const ready =
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.videoWidth > 0 &&
        video.videoHeight > 0;
      setFrameReady(ready);
      if (ready) setError('');
    };

    video.addEventListener('loadedmetadata', updateFrameReadiness);
    video.addEventListener('loadeddata', updateFrameReadiness);
    video.addEventListener('canplay', updateFrameReadiness);
    video.srcObject = stream;
    updateFrameReadiness();
    void video.play().catch(() => {
      if (!active) return;
      setFrameReady(false);
      setError('카메라 미리보기를 재생할 수 없어요. 다시 시도해 주세요.');
    });

    return () => {
      active = false;
      video.removeEventListener('loadedmetadata', updateFrameReadiness);
      video.removeEventListener('loadeddata', updateFrameReadiness);
      video.removeEventListener('canplay', updateFrameReadiness);
      if (video.srcObject === stream) {
        video.pause();
        video.srcObject = null;
      }
    };
  }, [stream]);

  // 미리보기 object URL은 사진이 바뀌거나 화면을 떠날 때 돌려준다.
  useEffect(() => {
    if (!captured) return;
    return () => URL.revokeObjectURL(captured);
  }, [captured]);

  // 화면이 숨으면(잠금·앱 전환) 카메라 미리보기를 끈다. 돌아오면 촬영 시작 버튼이 다시 보이고
  // 사용자가 눌러 다시 켠다. 사진을 만드는 중(preparing)에는 프레임을 읽고 있으므로 끄지 않는다.
  // biome-ignore lint/correctness/useExhaustiveDependencies: stopStream은 ref와 상태 setter만 쓰므로 매 렌더 새 함수여도 동작이 같다
  useEffect(() => {
    if (!stream) return;
    const handleVisibility = () => {
      if (document.visibilityState !== 'hidden' || preparingRef.current) return;
      stopStream();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [stream]);

  useEffect(() => {
    return () => {
      cameraRequestRef.current += 1;
      const currentStream = streamRef.current;
      streamRef.current = null;
      stopMediaStream(currentStream);
    };
  }, []);

  // 대기열이 이 주문의 사진을 올려 완료로 수렴하면(자동·지금 올리기) 목록으로 옮긴다.
  useEffect(() => {
    if (!isRoundDirect) return;
    return subscribePendingPhotoCompleted((completedOrderId) => {
      if (completedOrderId === orderId) goToList('/board?tab=delivering');
    });
  }, [isRoundDirect, orderId, goToList]);

  // 대기열 안내나 찍을 수 없는 까닭을 보이는 동안 카메라는 끈다(재촬영으로 새 키를 만들지 않는다).
  // biome-ignore lint/correctness/useExhaustiveDependencies: stopStream은 ref와 상태 setter만 쓰므로 매 렌더 새 함수여도 동작이 같다
  useEffect(() => {
    if (cameraClosed && stream) stopStream();
  }, [cameraClosed, stream]);

  // 보이던 항목이 저장소에서 사라지면(완료·삭제) "방금 넣음" 표시를 내린다.
  // 넣은 직후 저장소를 다시 읽기 전(아직 항목이 안 보이는 때)에는 내리지 않는다.
  const hasPendingEntry = pendingEntry !== null;
  const sawPendingEntryRef = useRef(false);
  useEffect(() => {
    if (hasPendingEntry) {
      sawPendingEntryRef.current = true;
      return;
    }
    if (sawPendingEntryRef.current) {
      sawPendingEntryRef.current = false;
      setQueuedNow(false);
    }
  }, [hasPendingEntry]);

  // 배송 중으로 읽은 주문이고 대기열을 읽어 이 주문의 사진이 없으면 카메라를 한 번 바로 켠다(Q64). 상세 안에서 열면
  // 상세가 읽어 둔 상태를 쓰므로 신호가 없어도 켜진다. 그 사이 보류됐으면 다시 읽은 뒤 위에서 끈다.
  const queueReady = pendingPhotos.ready;
  // biome-ignore lint/correctness/useExhaustiveDependencies: startCamera는 ref와 상태 setter만 쓰므로 매 렌더 새 함수여도 동작이 같다
  useEffect(() => {
    if (!isRoundDirect || !queueReady) return;
    const open = shouldOpenCameraOnArrival({
      orderStatus,
      hasPendingPhoto: showPendingPanel,
      alreadyUsed: cameraUsedRef.current,
      hidden: document.visibilityState === 'hidden',
    });
    // 대기 중인 사진이 있던 화면은 그 사진이 빠져도 저절로 켜지 않는다.
    if (showPendingPanel) cameraUsedRef.current = true;
    if (open) void startCamera();
  }, [isRoundDirect, queueReady, orderStatus, showPendingPanel]);

  async function startCamera() {
    cameraUsedRef.current = true;
    setError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(
        isRoundDirect
          ? '카메라를 사용할 수 없어요. 카메라 앱으로 찍거나 앨범에서 골라 주세요.'
          : '카메라를 사용할 수 없어요.',
      );
      return;
    }

    stopStream();
    const requestId = cameraRequestRef.current;

    try {
      // 해상도를 따로 청하지 않으면 브라우저가 640×480으로 여는 경우가 많아 밤 사진이 뭉개진다.
      // ideal이라 지원하지 않는 기기는 가능한 해상도로 열린다. 업로드 전 4MB 이하 JPEG 재인코딩은 그대로다.
      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      if (cameraRequestRef.current !== requestId) {
        stopMediaStream(nextStream);
        return;
      }
      streamRef.current = nextStream;
      setStream(nextStream);
    } catch {
      if (cameraRequestRef.current !== requestId) return;
      setError(
        isRoundDirect
          ? '카메라 접근 권한이 필요해요. 카메라 앱으로 찍거나 앨범에서 골라 주세요.'
          : '카메라 접근 권한이 필요해요.',
      );
    }
  }

  function stopStream() {
    cameraRequestRef.current += 1;
    const currentStream = streamRef.current;
    streamRef.current = null;
    stopMediaStream(currentStream);
    setStream(null);
    setFrameReady(false);
  }

  async function capture() {
    const video = videoRef.current;
    if (!video) return;
    if (
      !frameReady ||
      video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      video.videoWidth <= 0 ||
      video.videoHeight <= 0
    ) {
      setError('카메라 화면이 아직 준비되지 않았어요. 잠시 후 다시 시도해 주세요.');
      return;
    }
    if (preparingRef.current) return;
    preparingRef.current = true;
    setPreparing(true);
    const mark = markCapture(Date.now());
    try {
      // 카메라 프레임도 파일 선택과 같은 축소·재인코딩 경로를 탄다.
      const nextBlob = await encodeDeliveryJpeg(video, video.videoWidth, video.videoHeight);
      showPhoto(nextBlob, mark);
      stopStream();
    } catch (cause) {
      setError(encodeErrorMessage(cause));
    } finally {
      preparingRef.current = false;
      setPreparing(false);
    }
  }

  /** 사진을 만들기 전에 부른다. 만드는 동안 화면이 다시 읽은 값이 섞이지 않는다. */
  function markCapture(capturedAt: number): CaptureMark {
    return { capturedAt, holdAt: holdKnownAtCapture({ capturedAt, known: knownHoldRef.current }) };
  }

  function showPhoto(nextBlob: Blob, mark: CaptureMark) {
    setError('');
    captureMarkRef.current = mark;
    setBlob(nextBlob);
    setCaptured(URL.createObjectURL(nextBlob));
  }

  async function selectPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    stopStream();
    setCaptured(null);
    setBlob(null);

    if (file.type !== 'image/jpeg') {
      setError(NON_JPEG_PHOTO_MESSAGE);
      return;
    }
    if (preparingRef.current) return;
    preparingRef.current = true;
    setPreparing(true);
    setError('');
    const mark = markCapture(photoFileCapturedAt(file.lastModified, Date.now()));
    let decoded: DecodedPhoto | null = null;
    try {
      // 원본 카메라 사진은 서버 한도(5MB)를 넘기 쉬워 항상 축소해서 올린다.
      decoded = await loadImageSource(file);
      const nextBlob = await encodeDeliveryJpeg(decoded.source, decoded.width, decoded.height);
      showPhoto(nextBlob, mark);
    } catch (cause) {
      setError(encodeErrorMessage(cause));
    } finally {
      decoded?.release();
      preparingRef.current = false;
      setPreparing(false);
    }
  }

  function retake() {
    setCaptured(null);
    setBlob(null);
    startCamera();
  }

  // 거점 하차 명령 경로의 판매자 ID는 주소창 쿼리가 아니라 기사 주문 조회 응답에서 읽는다.
  // 같은 주문의 응답이 아니거나 형식이 맞지 않으면 null이고, 그때는 명령을 보내지 않는다.
  async function readOrderStoreId(token: string): Promise<string | null> {
    try {
      const response = await apiRead(`/driver/orders/${encodeURIComponent(orderId)}`, token);
      if (!response.ok) return null;
      const storeId = readDriverOrderStoreId(await response.json(), orderId);
      return isSafeApiPathSegment(storeId) ? storeId : null;
    } catch {
      return null;
    }
  }

  // 회차 직배송 완료. 여기서 보내지 않고 휴대폰 대기열에 먼저 저장한다. 보내기·재시도·로그인 만료 처리는
  // 대기열 실행기 하나가 맡고(PendingPhotoUploader), 이 화면은 대기열 안내로 바뀐다. 기사는 결과를 기다리지
  // 않고 떠날 수 있다. 완료 알림·최근 완료 기억·목록 이동도 실행기가 완료를 확인한 뒤에만 한다.
  async function queueRoundDirectPhoto(photo: Blob): Promise<void> {
    if (!userId) {
      setError(PHOTO_QUEUE_FAILED_MESSAGE);
      return;
    }
    // 멱등 키는 저장한 사진 하나에 하나다. 다시 보낼 때도 이 키와 이 바이트를 그대로 쓴다(인코딩은 결정적이지 않다).
    const entry = createPendingPhotoEntry({
      userId,
      orderId,
      storeId: loadedStoreIdRef.current,
      idempotencyKey: randomUuid(),
      bytes: await photo.arrayBuffer(),
      now: Date.now(),
      capturedAt: captureMarkRef.current.capturedAt,
      expectedHoldAt: captureMarkRef.current.holdAt,
    });
    // 이 주문의 사진이 이미 있으면(다른 탭) 그 사진을 덮지 않고 그 사진의 안내로 바꾼다.
    const saved = entry ? await enqueuePendingPhoto(entry, orderSummary) : 'failed';
    if (saved === 'failed') {
      setError(PHOTO_QUEUE_FAILED_MESSAGE);
      return;
    }
    setQueuedNow(true);
  }

  // 대기열 안내의 "지금 올리기". 자동 실행과 같은 함수·같은 잠금을 쓴다(새 키·새 사진을 만들지 않는다).
  async function uploadPendingNow() {
    if (pendingRunning) return;
    setPendingRunning(true);
    setPendingNote('');
    try {
      const result = await runPendingPhotoNow(orderId);
      if (result === 'not-due') setPendingNote(PENDING_PHOTO_MESSAGES.SOON);
    } finally {
      setPendingRunning(false);
    }
  }

  async function upload() {
    if (!blob || !sessionReady) return;
    if (uploadInFlightRef.current) return;
    uploadInFlightRef.current = true;
    setUploading(true);
    setError('');
    // 완료로 목록에 옮겨 가는 중이면 잠금을 풀지 않는다(옮겨 가기 전 버튼이 다시 켜져 같은 요청이 두 번 나가지 않게).
    let leaving = false;
    try {
      if (isRoundDirect) {
        await queueRoundDirectPhoto(blob);
        return;
      }
      if (!session) return;
      const token = session.user.accessToken;
      // 사진·명령을 보내기 전에 주문 응답에서 판매자 ID를 확인한다. 실패하면 아무 명령도 보내지 않는다.
      const storeId = await readOrderStoreId(token);
      if (storeId === null) {
        setError(ORDER_STORE_UNKNOWN_MESSAGE);
        return;
      }
      const photoUrl = await uploadLegacyHubPhoto(orderId, blob);
      const response = await apiFetch(
        `/stores/${apiPathSegment(storeId)}/orders/${apiPathSegment(orderId)}/status`,
        token,
        {
          method: 'PATCH',
          body: JSON.stringify({ status: 'HUB_ARRIVED', photoUrl }),
        },
      );
      if (!response.ok) throw new Error('거점 도착 전환 실패');
      let ack: { orderId?: unknown; status?: unknown };
      try {
        ack = (await response.json()) as { orderId?: unknown; status?: unknown };
      } catch {
        throw new Error('결과를 확인할 수 없어요. 주문 상태를 다시 확인해 주세요.');
      }
      if (ack.orderId !== orderId || ack.status !== 'HUB_ARRIVED') {
        throw new Error('결과를 확인할 수 없어요. 주문 상태를 다시 확인해 주세요.');
      }

      leaving = router.replace('/board?tab=delivering');
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.includes('결과를 확인할 수 없어요. 주문 상태를 다시 확인해 주세요.')
      ) {
        setError(error.message);
      } else {
        setError('업로드하지 못했어요. 다시 시도해 주세요.');
      }
    } finally {
      if (!leaving) {
        uploadInFlightRef.current = false;
        setUploading(false);
      }
    }
  }

  // 앱 안 이전 기록이 있을 때만 브라우저 뒤로, 없으면(새 탭·앱 재시작 뒤 복원) 그 주문 상세로 바꿔 보낸다(R-03).
  function goToOrder() {
    if (insideDetail) {
      closeInPlace(closePhotoHref(window.location.href));
      return;
    }
    if (resolveDriverDetailBackAction(readDriverDetailBackContext(window)) === 'back') {
      router.back();
      return;
    }
    router.replace(`/board/${encodeURIComponent(orderId)}`);
  }

  if (blockedMessage !== null) {
    return (
      <div
        role="status"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 200,
          backgroundColor: '#000',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 16,
          padding: 24,
        }}
      >
        <p
          className={cn(text, 'text-center')}
          style={{
            color: CAMERA_ON,
            fontSize: 'var(--font-size-md)',
            fontWeight: 'var(--fw-bold)',
            wordBreak: 'keep-all',
            overflowWrap: 'anywhere',
          }}
        >
          {blockedMessage}
        </p>
        <AppButton onClick={goToOrder} tone="camera" size="xl" fullWidth>
          주문 화면으로
        </AppButton>
      </div>
    );
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 200,
        backgroundColor: '#000',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <header
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          zIndex: 20,
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          // 홈 화면 앱(viewportFit cover·투명 상태 표시줄)에서 제목·주소 줄이 상태 표시줄에 가리지 않게 안전 영역만큼 내린다.
          padding: 'calc(16px + env(safe-area-inset-top)) 16px 16px',
          background: 'linear-gradient(to bottom, rgba(0,0,0,0.6), transparent)',
        }}
      >
        <button
          type="button"
          aria-label="뒤로가기"
          onClick={() => {
            stopStream();
            goToOrder();
          }}
          className="-ml-2.5 flex size-11 shrink-0 cursor-pointer appearance-none items-center justify-center border-0 bg-transparent p-0"
          style={{ color: CAMERA_ON }}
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
        <div style={{ minWidth: 0 }}>
          <h1
            className="m-0 leading-[1.3]"
            style={{
              color: CAMERA_ON,
              fontSize: 'var(--font-size-md)',
              fontWeight: 'var(--fw-bold)',
            }}
          >
            {isRoundDirect ? '배송 완료 사진' : '거점 하차 인증 사진'}
          </h1>
          {isRoundDirect && orderSummary && (
            <p
              className={cn(text, 'm-0 leading-[1.3]')}
              style={{
                color: CAMERA_ON,
                fontSize: 'var(--font-size-sm)',
                wordBreak: 'keep-all',
                overflowWrap: 'anywhere',
              }}
            >
              {photoOrderSummaryLine(orderSummary)}
            </p>
          )}
        </div>
      </header>

      <div style={{ flex: 1, position: 'relative' }}>
        {showPendingPanel && (
          <PendingPhotoPanel
            entry={pendingEntry}
            justQueued={queuedNow}
            memoryOnly={userId !== null && isPendingPhotoMemoryOnly(userId, orderId)}
            note={pendingNote}
            running={pendingRunning}
            onUploadNow={() => void uploadPendingNow()}
            onDismiss={() => {
              // 멈춘 사진을 확인하면 그 키·사진은 버리고 새로 찍게 한다.
              if (pendingEntry) void dismissPendingPhoto(pendingEntry);
              setQueuedNow(false);
              setCaptured(null);
              setBlob(null);
              setError('');
            }}
            onList={() => goToList('/board?tab=delivering')}
          />
        )}
        {!showPendingPanel && isRoundDirect && (
          <>
            <input
              ref={cameraAppInputRef}
              type="file"
              accept="image/jpeg"
              capture="environment"
              onChange={selectPhoto}
              aria-label="카메라 앱으로 찍기"
              style={{ display: 'none' }}
            />
            {/* capture가 있으면 휴대폰이 앨범 대신 카메라만 연다. 앨범 쪽에는 두지 않는다. */}
            <input
              ref={albumInputRef}
              type="file"
              accept="image/jpeg"
              onChange={selectPhoto}
              aria-label="앨범에서 고르기"
              style={{ display: 'none' }}
            />
          </>
        )}
        {!showPendingPanel && !stream && !captured && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 24,
            }}
          >
            <p
              className={cn(text, 'px-8 text-center')}
              style={{ color: CAMERA_ON, fontSize: 'var(--font-size-sm)', wordBreak: 'keep-all' }}
            >
              {isRoundDirect ? '문 앞 배송 완료 상태를 촬영해 주세요' : '하차 물품을 촬영해 주세요'}
            </p>
            <AppButton
              onClick={startCamera}
              disabled={preparing}
              tone="camera"
              size="xl"
              className="w-full max-w-[calc(100%-28px)]"
            >
              {isRoundDirect ? '카메라 촬영' : '사진 촬영'}
            </AppButton>
            {isRoundDirect && (
              <>
                <AppButton
                  onClick={() => {
                    cameraUsedRef.current = true;
                    cameraAppInputRef.current?.click();
                  }}
                  loading={preparing}
                  disabled={preparing}
                  tone="dark-gray"
                  size="md"
                  className="-mt-3 w-full max-w-[calc(100%-28px)]"
                >
                  카메라 앱으로 찍기
                </AppButton>
                <AppButton
                  onClick={() => {
                    cameraUsedRef.current = true;
                    albumInputRef.current?.click();
                  }}
                  disabled={preparing}
                  tone="dark-gray"
                  size="md"
                  className="-mt-3 w-full max-w-[calc(100%-28px)]"
                >
                  앨범에서 고르기
                </AppButton>
              </>
            )}
            {error && (
              <p
                className={cn(text, 'px-8 text-center')}
                style={{
                  color: CAMERA_DANGER,
                  fontSize: 'var(--font-size-sm)',
                  wordBreak: 'keep-all',
                  overflowWrap: 'anywhere',
                }}
              >
                {error}
              </p>
            )}
          </div>
        )}

        {!showPendingPanel && stream && (
          <>
            <video
              ref={videoRef}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
              }}
              playsInline
              muted
            />
            <div
              style={{
                position: 'absolute',
                bottom: 120,
                left: 0,
                right: 0,
                display: 'flex',
                justifyContent: 'center',
              }}
            >
              <button
                type="button"
                aria-label="사진 촬영"
                aria-busy={preparing}
                onClick={capture}
                style={{
                  width: 72,
                  height: 72,
                  borderRadius: '50%',
                  backgroundColor: CAMERA_ON,
                  border: '4px solid var(--driver-now-action)',
                  cursor: 'pointer',
                }}
                disabled={!frameReady}
              />
            </div>
          </>
        )}

        {!showPendingPanel && captured && (
          <Image
            src={captured}
            alt="촬영 미리보기"
            fill
            sizes="100vw"
            unoptimized
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'cover',
            }}
          />
        )}
      </div>

      {!showPendingPanel && (captured || isRoundDirect) && (
        <div
          style={{
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            display: 'flex',
            // 좁은 폭(360px)에서도 확정 버튼 글자가 잘리지 않게 한 줄 전체 폭으로 두고, 재촬영은 그 위에 쌓는다.
            flexDirection: 'column',
            gap: 12,
            padding: '16px 14px max(32px, calc(16px + env(safe-area-inset-bottom)))',
            background: 'linear-gradient(to top, rgba(0,0,0,0.7), transparent)',
          }}
        >
          {captured && (
            <AppButton onClick={retake} disabled={uploading} tone="dark-gray" size="md" fullWidth>
              재촬영
            </AppButton>
          )}
          <AppButton
            onClick={upload}
            disabled={!captured || uploading || !sessionReady}
            // 배송을 끝내는 주요 버튼은 상세의 "도착 사진 찍고 완료"와 같은 64px(AppButton xl)이다.
            size="xl"
            tone="camera"
            fullWidth
            // 찍기 전 꺼진 버튼이 검은 화면에서 가장 밝아 보이지 않게 어두운 면으로 둔다.
            className={captured ? undefined : 'disabled:bg-[#1c2420] disabled:text-[#a9b6ae]'}
            leftSection={uploading ? <Spinner size={18} className="text-current" /> : null}
          >
            {uploading ? '올리는 중…' : isRoundDirect ? '사진을 등록하고 배송 완료' : '업로드'}
          </AppButton>
        </div>
      )}

      {!showPendingPanel && error && captured && (
        <div
          style={{
            position: 'absolute',
            // 제목 아래 주소 줄이 있으면 머리가 길어지므로 그만큼 내려 가리지 않는다.
            top: `calc(${orderSummary ? 104 : 80}px + env(safe-area-inset-top))`,
            left: 14,
            right: 14,
            backgroundColor: 'var(--color-danger-surface)',
            color: 'var(--driver-danger-ink)',
            fontSize: 'var(--font-size-sm)',
            fontWeight: 'var(--fw-bold)',
            textAlign: 'center',
            wordBreak: 'keep-all',
            overflowWrap: 'anywhere',
            padding: '12px 16px',
            borderRadius: 14,
          }}
        >
          {error}
        </div>
      )}
    </div>
  );
}

/**
 * 사진 업로드 대기열 안내(회차 직배송). 이 주문의 사진이 대기열에 있으면 재촬영 대신 이 안내를 보인다.
 * - 기다림: 저장 안내 + "지금 올리기"(자동 실행과 같은 함수·잠금).
 * - 보내는 중: 올리는 중 안내(버튼 꺼짐).
 * - 멈춤: 원인 안내 + "확인했어요"(항목을 지우면 다시 촬영할 수 있다).
 */
function PendingPhotoPanel({
  entry,
  justQueued,
  memoryOnly,
  note,
  running,
  onUploadNow,
  onDismiss,
  onList,
}: {
  entry: PendingPhotoSummary | null;
  justQueued: boolean;
  memoryOnly: boolean;
  note: string;
  running: boolean;
  onUploadNow: () => void;
  onDismiss: () => void;
  onList: () => void;
}) {
  const now = Date.now();
  const kind = entry ? pendingPhotoBadgeKind(entry, now) : 'waiting';
  let message: string = PENDING_PHOTO_MESSAGES.ENQUEUED;
  if (memoryOnly && kind !== 'failed') message = PENDING_PHOTO_MESSAGES.MEMORY_ONLY;
  else if (kind === 'sending') message = PENDING_PHOTO_MESSAGES.SENDING_LEAVE;
  else if (entry && (kind === 'failed' || !justQueued || entry.lastFailure === 'SESSION')) {
    message = pendingPhotoStatusMessage(entry, now);
  }
  return (
    <div
      role="status"
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 16,
        padding: 24,
      }}
    >
      <p
        className={cn(text, 'text-center')}
        style={{
          color: kind === 'failed' ? CAMERA_DANGER : CAMERA_ON,
          fontSize: 'var(--font-size-md)',
          fontWeight: 'var(--fw-bold)',
          wordBreak: 'keep-all',
          overflowWrap: 'anywhere',
        }}
      >
        {message}
      </p>
      {note && (
        <p
          className={cn(text, 'text-center')}
          style={{ color: CAMERA_ON, fontSize: 'var(--font-size-sm)', wordBreak: 'keep-all' }}
        >
          {note}
        </p>
      )}
      {kind === 'failed' ? (
        <AppButton onClick={onDismiss} tone="camera" size="xl" fullWidth>
          확인했어요
        </AppButton>
      ) : (
        <AppButton
          onClick={onUploadNow}
          loading={running || kind === 'sending'}
          disabled={running || kind === 'sending' || entry === null}
          tone="camera"
          size="xl"
          fullWidth
        >
          {kind === 'sending' ? '올리는 중…' : '지금 올리기'}
        </AppButton>
      )}
      <AppButton onClick={onList} tone="dark-gray" size="md" fullWidth>
        목록으로
      </AppButton>
    </div>
  );
}
