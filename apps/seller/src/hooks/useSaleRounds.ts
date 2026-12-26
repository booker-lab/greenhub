'use client';

import type {
  SaleRound,
  SaleRoundDeliveryRegion,
  SaleRoundItem,
  SaleRoundLimits,
  SaleRoundSchedule,
  SaleRoundStatus,
} from '@greenhub/shared';
import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiJson } from '@/lib/api';
import { shouldPollSellerOrders } from './useOrders.freshness';

const SALE_ROUND_STATUSES = new Set<SaleRoundStatus>([
  'DRAFT',
  'SCHEDULED',
  'OPEN',
  'CLOSED',
  'COMPLETED',
  'CANCELLED',
]);
const SALE_ROUND_CLOSE_REASONS = new Set(['SCHEDULE_ENDED', 'CAPACITY', 'MANUAL']);
const SALE_ROUND_CANCELLATION_STATUSES = new Set(['CANCELLING', 'LOCAL_FAILED', 'COMPLETED']);
const SALE_ROUND_ITEM_STATUSES = new Set(['ACTIVE', 'HIDDEN', 'SOLD_OUT', 'CLOSED']);

export interface SaleRoundItemInput {
  productId: string;
  roundPrice: number;
  saleLimitQuantity: number;
  displayOrder: number;
  roundNote?: string;
}

export interface CreateSaleRoundInput {
  name: string;
  schedule: SaleRoundSchedule;
  deliveryRegion: SaleRoundDeliveryRegion;
  limits: SaleRoundLimits;
  items: SaleRoundItemInput[];
  carrotLandingUrl?: string;
}

export type UpdateSaleRoundInput = Partial<CreateSaleRoundInput> & {
  /** 편집을 시작한 회차의 updatedAt. 그 뒤 다른 곳에서 바뀌었으면 서버가 409로 거절한다. */
  expectedUpdatedAt?: string;
};

export interface CopySaleRoundInput {
  sourceRoundId: string;
  name: string;
  schedule: SaleRoundSchedule;
  carrotLandingUrl?: string;
}

export type SellerSaleRound = SaleRound & { items: SaleRoundItem[] };
export type SaleRoundOperation = 'detail' | 'create' | 'save' | 'copy' | 'status' | 'complete';

export interface UseSaleRoundsResult {
  rounds: SaleRound[];
  loading: boolean;
  error: string | null;
  pendingOperation: SaleRoundOperation | null;
  operationLoading: boolean;
  operationError: string | null;
  refetch: () => Promise<void>;
  getRound: (roundId: string) => Promise<SellerSaleRound>;
  /** 진행 표시·버튼 잠금 없이 상세를 다시 읽는다. 그사이 다른 회차 작업이 있었으면 null이다. */
  refreshRound: (roundId: string) => Promise<SellerSaleRound | null>;
  createRound: (input: CreateSaleRoundInput) => Promise<SellerSaleRound>;
  saveRound: (roundId: string, input: UpdateSaleRoundInput) => Promise<SellerSaleRound>;
  copyRound: (input: CopySaleRoundInput) => Promise<SellerSaleRound>;
  changeStatus: (roundId: string, status: SaleRoundStatus) => Promise<SaleRound>;
  completeRound: (roundId: string) => Promise<SaleRound>;
  clearOperationError: () => void;
}

type ApiContext = {
  storeId: string;
  accessToken: string;
  basePath: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0;
}

function isIsoString(value: unknown): value is string {
  return isNonEmptyString(value) && !Number.isNaN(Date.parse(value)) && value.includes('T');
}

function isNullableIsoString(value: unknown): value is string | null {
  return value === null || isIsoString(value);
}

function isSaleRoundStatus(value: unknown): value is SaleRoundStatus {
  return typeof value === 'string' && SALE_ROUND_STATUSES.has(value as SaleRoundStatus);
}

function hasRoundShape(value: Record<string, unknown>): boolean {
  const schedule = value.schedule;
  const deliveryRegion = value.deliveryRegion;
  const limits = value.limits;
  const counters = value.counters;
  const cancellation = value.cancellation;

  return (
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.storeId) &&
    isNonEmptyString(value.name) &&
    isSaleRoundStatus(value.status) &&
    (value.closeReason === null ||
      (typeof value.closeReason === 'string' && SALE_ROUND_CLOSE_REASONS.has(value.closeReason))) &&
    isRecord(schedule) &&
    isIsoString(schedule.orderOpenAt) &&
    isIsoString(schedule.orderCloseAt) &&
    isIsoString(schedule.auctionAt) &&
    isIsoString(schedule.deliveryStartAt) &&
    isIsoString(schedule.deliveryEndAt) &&
    schedule.timezone === 'Asia/Seoul' &&
    isRecord(deliveryRegion) &&
    isNonEmptyString(deliveryRegion.id) &&
    isNonEmptyString(deliveryRegion.label) &&
    isNonEmptyString(deliveryRegion.province) &&
    isNonEmptyString(deliveryRegion.city) &&
    typeof deliveryRegion.enabled === 'boolean' &&
    isRecord(limits) &&
    isPositiveInteger(limits.maxDeliveryAddresses) &&
    isPositiveInteger(limits.maxItemQuantity) &&
    isRecord(counters) &&
    isNonNegativeInteger(counters.reservedDeliveryAddresses) &&
    isNonNegativeInteger(counters.reservedItemQuantity) &&
    isNonNegativeInteger(counters.orderedDeliveryAddresses) &&
    isNonNegativeInteger(counters.orderedItemQuantity) &&
    isNonNegativeInteger(counters.heldOrderCount) &&
    (value.carrotLandingUrl === null || typeof value.carrotLandingUrl === 'string') &&
    (cancellation === null ||
      (isRecord(cancellation) &&
        typeof cancellation.status === 'string' &&
        SALE_ROUND_CANCELLATION_STATUSES.has(cancellation.status) &&
        isNonEmptyString(cancellation.reason) &&
        (cancellation.failedOrderId === null || isNonEmptyString(cancellation.failedOrderId)) &&
        isIsoString(cancellation.updatedAt) &&
        isNullableIsoString(cancellation.completedAt))) &&
    isNullableIsoString(value.cancelledAt) &&
    isNullableIsoString(value.completedAt) &&
    isIsoString(value.createdAt) &&
    isIsoString(value.updatedAt)
  );
}

function readRoundSummary(
  payload: unknown,
  expectedStoreId: string,
  expectedRoundId?: string,
): SaleRound {
  if (
    !isRecord(payload) ||
    !hasRoundShape(payload) ||
    payload.storeId !== expectedStoreId ||
    (expectedRoundId !== undefined && payload.id !== expectedRoundId)
  ) {
    throw new Error('회차 응답 형식이 올바르지 않습니다.');
  }
  return payload as unknown as SaleRound;
}

export function readRoundDetail(
  payload: unknown,
  expectedStoreId: string,
  expectedRoundId?: string,
): SellerSaleRound {
  const round = readRoundSummary(payload, expectedStoreId, expectedRoundId);
  const items = (payload as Record<string, unknown>).items;
  if (
    !Array.isArray(items) ||
    items.some(
      (item) =>
        !isRecord(item) ||
        !isNonEmptyString(item.id) ||
        item.roundId !== round.id ||
        item.storeId !== expectedStoreId ||
        !isNonEmptyString(item.productId) ||
        !isNonEmptyString(item.productNameSnapshot) ||
        (item.productImageUrlSnapshot !== null &&
          typeof item.productImageUrlSnapshot !== 'string') ||
        !isPositiveInteger(item.roundPrice) ||
        !isPositiveInteger(item.saleLimitQuantity) ||
        !isNonNegativeInteger(item.reservedQuantity) ||
        !isNonNegativeInteger(item.orderedQuantity) ||
        !isNonNegativeInteger(item.displayOrder) ||
        typeof item.status !== 'string' ||
        !SALE_ROUND_ITEM_STATUSES.has(item.status) ||
        (item.roundNote !== undefined && typeof item.roundNote !== 'string') ||
        !isIsoString(item.createdAt) ||
        !isIsoString(item.updatedAt),
    )
  ) {
    throw new Error('회차 상세 응답 형식이 올바르지 않습니다.');
  }
  return payload as SellerSaleRound;
}

function readRoundList(payload: unknown, expectedStoreId: string): SaleRound[] {
  if (!isRecord(payload) || !Array.isArray(payload.items)) {
    throw new Error('회차 목록 응답 형식이 올바르지 않습니다.');
  }
  return payload.items.map((round) => readRoundSummary(round, expectedStoreId));
}

function toRoundSummary(round: SaleRound): SaleRound {
  const { items: _items, ...summary } = round as SaleRound & { items?: unknown };
  return summary;
}

function mergeRound(rounds: SaleRound[], round: SaleRound): SaleRound[] {
  const summary = toRoundSummary(round);
  const index = rounds.findIndex((item) => item.id === summary.id);
  if (index === -1) return [summary, ...rounds];
  return rounds.map((item, itemIndex) => (itemIndex === index ? summary : item));
}

function requireIdentifier(value: string, label: string): string {
  if (!isNonEmptyString(value)) throw new Error(`${label}이(가) 필요합니다.`);
  return encodeURIComponent(value);
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/**
 * 셀러 소유 스토어의 회차 API 경계.
 * 목록 재조회는 늦게 도착한 이전 요청을 폐기하며, mutation 성공 응답을 먼저 반영한 뒤
 * 서버 목록을 다시 조회한다. 재조회 실패 시 확인된 mutation 결과는 유지하고 `error`에 남긴다.
 * pollIntervalMs를 넘기면 화면이 보이는 동안 그 간격으로, 화면에 돌아오면 바로 목록을 조용히 다시 읽는다
 * (불러오는 중 표시로 되돌리지 않고, 실패하면 이전 목록을 그대로 둔다).
 */
export function useSaleRounds({
  pollIntervalMs = 0,
}: {
  pollIntervalMs?: number;
} = {}): UseSaleRoundsResult {
  const { data: session, status: sessionStatus } = useSession();
  const storeId = session?.user.storeId;
  const accessToken = session?.user.accessToken;

  const [rounds, setRounds] = useState<SaleRound[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingOperation, setPendingOperation] = useState<SaleRoundOperation | null>(null);
  const [operationError, setOperationError] = useState<string | null>(null);
  const listRequestId = useRef(0);
  const listInFlight = useRef(false);
  const operationRef = useRef<SaleRoundOperation | null>(null);
  // 지금 진행 중인 작업의 번호. 앞선 상세 조회가 새 상세 조회로 대체됐을 때, 늦게 끝난
  // 앞선 조회가 새 조회의 진행 표시·오류를 지우거나 덮지 않게 한다.
  const operationOwnerRef = useRef(0);
  // 토큰 문자열은 세션 유지(약 2분 확인)로 갱신될 때마다 바뀐다. 요청 함수가 토큰 값에 묶이면
  // 그 함수를 effect 의존성으로 쓰는 회차 상세가 다시 조회되며 편집 중인 폼이 초기화된다.
  // 그래서 토큰은 호출 시점에 ref로 읽고, 요청 함수는 스토어와 토큰 유무가 바뀔 때만 새로 만든다.
  const accessTokenRef = useRef(accessToken);
  accessTokenRef.current = accessToken;
  const hasAccessToken = Boolean(accessToken);
  // 토큰 갱신(update) 동안 세션은 잠깐 loading이 되지만 기존 토큰을 그대로 들고 있다.
  // 토큰이 아직 없을 때만 세션을 기다리는 중으로 본다.
  const sessionPending = sessionStatus === 'loading' && !hasAccessToken;

  const getApiContext = useCallback((): ApiContext => {
    const currentAccessToken = accessTokenRef.current;
    if (!storeId || !hasAccessToken || !currentAccessToken) {
      throw new Error('판매자 가게 정보를 확인할 수 없습니다.');
    }
    return {
      storeId,
      accessToken: currentAccessToken,
      basePath: `/stores/${encodeURIComponent(storeId)}/sale-rounds`,
    };
  }, [storeId, hasAccessToken]);

  // 목록도 같은 이유로 토큰은 ref로 읽어, 스토어·토큰 유무가 바뀔 때만 다시 받는다.
  const requestRounds = useCallback(
    async (quiet: boolean) => {
      const currentRequestId = ++listRequestId.current;
      if (sessionPending) {
        setLoading(true);
        return;
      }
      const accessToken = accessTokenRef.current;
      if (!storeId || !hasAccessToken || !accessToken) {
        setRounds([]);
        setLoading(false);
        setError('판매자 가게 정보를 확인할 수 없습니다.');
        return;
      }

      listInFlight.current = true;
      if (!quiet) {
        setLoading(true);
        setError(null);
      }
      try {
        const payload = await apiJson(
          `/stores/${encodeURIComponent(storeId)}/sale-rounds`,
          accessToken,
        );
        const nextRounds = readRoundList(payload, storeId);
        if (listRequestId.current === currentRequestId) {
          setRounds(nextRounds);
          setError(null);
        }
      } catch (requestError) {
        if (listRequestId.current === currentRequestId && !quiet) {
          setError(errorMessage(requestError, '회차 목록을 불러오지 못했습니다.'));
        }
      } finally {
        if (listRequestId.current === currentRequestId) {
          listInFlight.current = false;
          setLoading(false);
        }
      }
    },
    [sessionPending, storeId, hasAccessToken],
  );
  const loadRounds = useCallback(() => requestRounds(false), [requestRounds]);

  useEffect(() => {
    void loadRounds();
    return () => {
      listRequestId.current += 1;
      listInFlight.current = false;
    };
  }, [loadRounds]);
  // 목록 재조회는 세션 대기 상태에도 묶여 있으므로 요청 함수 정체성에 섞지 않는다.
  const loadRoundsRef = useRef(loadRounds);
  loadRoundsRef.current = loadRounds;

  // 읽는 중이거나 회차를 바꾸는 중이면 건너뛴다. 바꾼 뒤에는 그 작업이 목록을 다시 읽는다.
  useEffect(() => {
    if (pollIntervalMs <= 0) return;
    const revalidate = () => {
      const hidden = document.visibilityState === 'hidden';
      const inFlight = listInFlight.current || operationRef.current !== null;
      if (shouldPollSellerOrders({ hidden, inFlight })) void requestRounds(true);
    };
    const timer = setInterval(revalidate, pollIntervalMs);
    window.addEventListener('focus', revalidate);
    document.addEventListener('visibilitychange', revalidate);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', revalidate);
      document.removeEventListener('visibilitychange', revalidate);
    };
  }, [pollIntervalMs, requestRounds]);

  const runOperation = useCallback(
    async <T>(
      operation: SaleRoundOperation,
      request: (context: ApiContext) => Promise<T>,
      changedRound?: (result: T) => SaleRound,
    ): Promise<T> => {
      // 상세 조회끼리는 새 조회가 앞선 조회를 대체한다. 회차 상세 화면은 effect를 다시 돌릴 때
      // (개발 모드 Strict Mode의 두 번 실행 등) 앞선 응답을 요청 번호로 버리므로 막을 이유가 없다.
      // 변경 작업과 상세 조회 사이, 변경 작업끼리는 그대로 막는다.
      const inFlight = operationRef.current;
      if (inFlight && !(inFlight === 'detail' && operation === 'detail')) {
        const concurrentError = new Error('진행 중인 회차 작업이 끝난 뒤 다시 시도해 주세요.');
        setOperationError(concurrentError.message);
        throw concurrentError;
      }

      const owner = ++operationOwnerRef.current;
      const isCurrent = () => operationOwnerRef.current === owner;
      operationRef.current = operation;
      setPendingOperation(operation);
      setOperationError(null);
      try {
        const result = await request(getApiContext());
        if (changedRound) {
          setRounds((current) => mergeRound(current, changedRound(result)));
          await loadRoundsRef.current();
        }
        return result;
      } catch (requestError) {
        if (isCurrent()) {
          setOperationError(errorMessage(requestError, '회차 작업을 완료하지 못했습니다.'));
        }
        throw requestError;
      } finally {
        if (isCurrent()) {
          operationRef.current = null;
          setPendingOperation(null);
        }
      }
    },
    [getApiContext],
  );

  const getRound = useCallback(
    (roundId: string) =>
      runOperation('detail', async (context) => {
        const safeRoundId = requireIdentifier(roundId, '회차 ID');
        const payload = await apiJson(`${context.basePath}/${safeRoundId}`, context.accessToken);
        return readRoundDetail(payload, context.storeId, roundId);
      }),
    [runOperation],
  );

  const refreshRound = useCallback(
    async (roundId: string) => {
      if (operationRef.current !== null) return null;
      const owner = operationOwnerRef.current;
      const context = getApiContext();
      const payload = await apiJson(
        `${context.basePath}/${requireIdentifier(roundId, '회차 ID')}`,
        context.accessToken,
      );
      const round = readRoundDetail(payload, context.storeId, roundId);
      // 읽는 사이에 저장·상태 변경이 시작됐으면 그 결과보다 옛 값일 수 있어 버린다.
      return operationOwnerRef.current === owner ? round : null;
    },
    [getApiContext],
  );

  const createRound = useCallback(
    (input: CreateSaleRoundInput) =>
      runOperation(
        'create',
        async (context) => {
          const payload = await apiJson(context.basePath, context.accessToken, {
            method: 'POST',
            body: JSON.stringify(input),
          });
          return readRoundDetail(payload, context.storeId);
        },
        (round) => round,
      ),
    [runOperation],
  );

  const saveRound = useCallback(
    (roundId: string, input: UpdateSaleRoundInput) =>
      runOperation(
        'save',
        async (context) => {
          const safeRoundId = requireIdentifier(roundId, '회차 ID');
          const payload = await apiJson(`${context.basePath}/${safeRoundId}`, context.accessToken, {
            method: 'PATCH',
            body: JSON.stringify(input),
          });
          return readRoundDetail(payload, context.storeId, roundId);
        },
        (round) => round,
      ),
    [runOperation],
  );

  const copyRound = useCallback(
    (input: CopySaleRoundInput) =>
      runOperation(
        'copy',
        async (context) => {
          const payload = await apiJson(`${context.basePath}/copy`, context.accessToken, {
            method: 'POST',
            body: JSON.stringify(input),
          });
          return readRoundDetail(payload, context.storeId);
        },
        (round) => round,
      ),
    [runOperation],
  );

  const changeStatus = useCallback(
    (roundId: string, status: SaleRoundStatus) =>
      runOperation(
        'status',
        async (context) => {
          const safeRoundId = requireIdentifier(roundId, '회차 ID');
          const payload = await apiJson(
            `${context.basePath}/${safeRoundId}/status`,
            context.accessToken,
            {
              method: 'PATCH',
              body: JSON.stringify({ status }),
            },
          );
          return readRoundSummary(payload, context.storeId, roundId);
        },
        (round) => round,
      ),
    [runOperation],
  );

  const completeRound = useCallback(
    (roundId: string) =>
      runOperation(
        'complete',
        async (context) => {
          const safeRoundId = requireIdentifier(roundId, '회차 ID');
          const payload = await apiJson(
            `${context.basePath}/${safeRoundId}/complete`,
            context.accessToken,
            { method: 'PATCH' },
          );
          return readRoundSummary(payload, context.storeId, roundId);
        },
        (round) => round,
      ),
    [runOperation],
  );

  const clearOperationError = useCallback(() => setOperationError(null), []);

  return {
    rounds,
    loading,
    error,
    pendingOperation,
    operationLoading: pendingOperation !== null,
    operationError,
    refetch: loadRounds,
    getRound,
    refreshRound,
    createRound,
    saveRound,
    copyRound,
    changeStatus,
    completeRound,
    clearOperationError,
  };
}
