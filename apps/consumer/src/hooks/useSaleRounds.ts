'use client';

import type { SaleRound, SaleRoundItem } from '@greenhub/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiBaseUrl } from '@/lib/api-base-url';
import { customerLoadErrorMessage } from '@/lib/load-error-message';
import { isRoundFull } from '@/lib/round-schedule-label';
import { sharedRequest } from '@/lib/shared-request';

const API_URL = getApiBaseUrl();

/** 홈·카테고리에 보이는 지난 회차(마감·완료) 개수. 회차가 쌓여도 화면과 응답이 커지지 않게 한다. */
export const PAST_ROUND_DISPLAY_LIMIT = 2;
/**
 * 서버에서 받는 지난 회차 개수. 판매 중·예정 회차가 없으면 가장 최근 마감 회차가 "지금 회차"가 되므로,
 * 그때도 지난 회차가 PAST_ROUND_DISPLAY_LIMIT개 남도록 하나 더 받는다.
 */
const PAST_ROUND_FETCH_LIMIT = PAST_ROUND_DISPLAY_LIMIT + 1;
/** 홈·상품 상세·장바구니·결제가 같은 매장 회차를 잇달아 부를 때 한 번만 보내도록 공유하는 시간. */
const SALE_ROUNDS_SHARE_TTL_MS = 30_000;

export type PublicSaleRound = SaleRound & { items: SaleRoundItem[] };
export type SaleRoundsRequestStatus =
  | 'loading'
  | 'error'
  | 'empty'
  | 'success'
  | 'refreshing'
  | 'stale';

export interface SaleRoundsState {
  rounds: PublicSaleRound[];
  currentRound: PublicSaleRound | null;
  pastRounds: PublicSaleRound[];
  status: SaleRoundsRequestStatus;
  loading: boolean;
  error: string | null;
  isEmpty: boolean;
  isRefreshing: boolean;
  isStale: boolean;
}

export interface UseSaleRoundsResult extends SaleRoundsState {
  refetch: () => void;
}

type FetchPublicSaleRounds = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function emptyData() {
  return {
    rounds: [],
    currentRound: null,
    pastRounds: [],
  } satisfies Pick<SaleRoundsState, 'rounds' | 'currentRound' | 'pastRounds'>;
}

export function createLoadingSaleRoundsState(): SaleRoundsState {
  return {
    ...emptyData(),
    status: 'loading',
    loading: true,
    error: null,
    isEmpty: false,
    isRefreshing: false,
    isStale: false,
  };
}

export function createEmptySaleRoundsState(): SaleRoundsState {
  return {
    ...emptyData(),
    status: 'empty',
    loading: false,
    error: null,
    isEmpty: true,
    isRefreshing: false,
    isStale: false,
  };
}

/**
 * 화면에 보일 회차 조회 오류 문구. 브라우저 원문("Failed to fetch")·HTTP 상태 코드·응답 형식 오류 원문은
 * 내지 않고 연결 안내나 "판매 회차를 불러오지 못했어요" 안내로 바꾼다(lib/load-error-message).
 */
export function saleRoundsErrorMessage(error: unknown): string {
  return customerLoadErrorMessage(error, '판매 회차를');
}

export function createErrorSaleRoundsState(error: unknown): SaleRoundsState {
  return {
    ...emptyData(),
    status: 'error',
    loading: false,
    error: saleRoundsErrorMessage(error),
    isEmpty: false,
    isRefreshing: false,
    isStale: false,
  };
}

function dateMillis(round: SaleRound) {
  const value = new Date(round.schedule.orderOpenAt).getTime();
  return Number.isNaN(value) ? 0 : value;
}

function sortLatestFirst(rounds: PublicSaleRound[]) {
  return [...rounds].sort((a, b) => dateMillis(b) - dateMillis(a));
}

/**
 * 화면의 "지금 회차". 판매 중 → 자리가 모두 찬 이번 회차(자리가 나면 다시 열린다) → 가장 가까운 예정 → 최근 마감 순이다.
 * 예정인지는 서버 상태로만 정한다. 기기 시계가 빨라 주문 시작을 지났다고 읽어도 서버가 열기 전까지는 예정이다.
 */
function selectCurrentRound(rounds: PublicSaleRound[], now: Date) {
  const nowMillis = now.getTime();
  const activeRound =
    rounds.find((round) => round.status === 'OPEN') ??
    rounds.find((round) => isRoundFull(round, nowMillis));
  if (activeRound) return activeRound;

  const scheduledRound = rounds
    .filter((round) => round.status === 'SCHEDULED')
    .sort((a, b) => dateMillis(a) - dateMillis(b))[0];
  if (scheduledRound) return scheduledRound;

  return rounds.find((round) => round.status === 'CLOSED') ?? null;
}

function createSuccessSaleRoundsState(rounds: PublicSaleRound[], now: Date): SaleRoundsState {
  const sortedRounds = sortLatestFirst(rounds);
  const currentRound = selectCurrentRound(sortedRounds, now);
  const pastRounds = sortedRounds
    .filter(
      (round) =>
        round.id !== currentRound?.id &&
        (round.status === 'CLOSED' || round.status === 'COMPLETED'),
    )
    .slice(0, PAST_ROUND_DISPLAY_LIMIT);

  return {
    rounds: sortedRounds,
    currentRound,
    pastRounds,
    status: 'success',
    loading: false,
    error: null,
    isEmpty: false,
    isRefreshing: false,
    isStale: false,
  };
}

/** 이미 고객 문구로 바뀐 오류 상태의 error(문자열)는 그대로 쓰고, 그 밖의 원래 오류는 고객 문구로 바꾼다. */
function readErrorMessage(error: unknown): string {
  if (typeof error === 'string' && error.length > 0) return error;
  return saleRoundsErrorMessage(error);
}

export function hasRecoverableSaleRoundsData(state: SaleRoundsState): boolean {
  return state.rounds.length > 0;
}

export function createRefreshingSaleRoundsState(previous: SaleRoundsState): SaleRoundsState {
  return {
    rounds: previous.rounds,
    currentRound: previous.currentRound,
    pastRounds: previous.pastRounds,
    status: 'refreshing',
    loading: false,
    error: null,
    isEmpty: false,
    isRefreshing: true,
    isStale: false,
  };
}

export function createStaleSaleRoundsState(
  previous: SaleRoundsState,
  error: unknown,
): SaleRoundsState {
  return {
    rounds: previous.rounds,
    currentRound: previous.currentRound,
    pastRounds: previous.pastRounds,
    status: 'stale',
    loading: false,
    error: readErrorMessage(error),
    isEmpty: false,
    isRefreshing: false,
    isStale: true,
  };
}

export function resolveSaleRoundsRefreshStart(previous: SaleRoundsState): SaleRoundsState {
  if (hasRecoverableSaleRoundsData(previous)) {
    return createRefreshingSaleRoundsState(previous);
  }
  return createLoadingSaleRoundsState();
}

export function resolveSaleRoundsRefreshResult(
  previous: SaleRoundsState,
  next: SaleRoundsState,
): SaleRoundsState {
  if (next.status === 'error' && hasRecoverableSaleRoundsData(previous)) {
    return createStaleSaleRoundsState(previous, next.error);
  }
  return next;
}

function readRoundsWithItems(payload: unknown): PublicSaleRound[] {
  if (
    typeof payload !== 'object' ||
    payload === null ||
    !('items' in payload) ||
    !Array.isArray(payload.items)
  ) {
    throw new Error('회차 목록 응답 형식이 올바르지 않습니다.');
  }
  return payload.items.map(readRoundDetail);
}

function readRoundDetail(payload: unknown): PublicSaleRound {
  if (
    typeof payload !== 'object' ||
    payload === null ||
    !('id' in payload) ||
    !('items' in payload) ||
    !Array.isArray(payload.items)
  ) {
    throw new Error('회차 상세 응답 형식이 올바르지 않습니다.');
  }
  return payload as PublicSaleRound;
}

/** 회차 목록을 읽어 성공·빈 상태를 돌려준다. 실패하면 원래 오류를 그대로 던진다(고객 문구는 부르는 쪽에서 만든다). */
async function fetchSaleRoundsOrThrow(
  storeId: string,
  fetcher: FetchPublicSaleRounds,
  now: Date,
): Promise<SaleRoundsState> {
  // 판매 중·예정 회차 전부와 최근 지난 회차만 상품까지 한 번에 받는다(회차마다 상세를 따로 부르지 않는다).
  const roundsUrl = `${publicRoundsUrl(storeId)}?include=items&past=${PAST_ROUND_FETCH_LIMIT}`;
  const response = await fetcher(roundsUrl);
  if (!response.ok) {
    throw new Error(`회차 조회 오류: ${response.status}`);
  }

  const rounds = readRoundsWithItems(await response.json());
  if (rounds.length === 0) return createEmptySaleRoundsState();
  return createSuccessSaleRoundsState(rounds, now);
}

export async function fetchPublicSaleRoundsState(
  storeId: string,
  fetcher: FetchPublicSaleRounds = fetch,
  now: Date = new Date(),
): Promise<SaleRoundsState> {
  try {
    return await fetchSaleRoundsOrThrow(storeId, fetcher, now);
  } catch (error: unknown) {
    return createErrorSaleRoundsState(error);
  }
}

function publicRoundsUrl(storeId: string) {
  return `${API_URL}/stores/${encodeURIComponent(storeId)}/sale-rounds/public`;
}

/**
 * 같은 매장 회차 조회를 화면 사이에서 잠깐 공유한다(lib/shared-request).
 * 실패는 공유하지 않고, fresh(다시 불러오기·주문 시작/마감 경계 다시 조회)는 공유된 결과를 쓰지 않는다.
 */
export function loadPublicSaleRoundsState(
  storeId: string,
  options: { fresh?: boolean } = {},
): Promise<SaleRoundsState> {
  // 실패는 원래 오류 그대로 던져 공유하지 않고, 고객 문구는 마지막에 한 번만 만든다
  // (이미 바꾼 문구를 다시 바꾸면 연결 실패 안내가 일반 안내로 덮인다).
  return sharedRequest(
    `sale-rounds:${storeId}`,
    () => fetchSaleRoundsOrThrow(storeId, fetch, new Date()),
    { ttlMs: SALE_ROUNDS_SHARE_TTL_MS, fresh: options.fresh },
  ).catch((error: unknown) => createErrorSaleRoundsState(error));
}

/** 공개 회차 하나(상품 포함). 없거나 공개되지 않은 회차는 null, 연결·서버 문제로 읽지 못하면 던진다. */
export async function fetchPublicSaleRound(
  storeId: string,
  roundId: string,
  fetcher: FetchPublicSaleRounds = fetch,
): Promise<PublicSaleRound | null> {
  const response = await fetcher(`${publicRoundsUrl(storeId)}/${encodeURIComponent(roundId)}`);
  if (response.status >= 500 || response.status === 408 || response.status === 429) {
    throw new Error(`판매 회차 조회 오류: ${response.status}`);
  }
  if (!response.ok) return null;
  const round = readRoundDetail(await response.json());
  return round.id === roundId && round.storeId === storeId ? round : null;
}

export type PublicSaleRoundLookup =
  | { status: 'idle' | 'loading' | 'missing'; round: null }
  | { status: 'error'; round: null; error: string }
  | { status: 'ready'; round: PublicSaleRound };

/**
 * 목록에 없는 오래된 지난 회차를 하나만 따로 읽는다. 목록은 최근 지난 회차만 담으므로
 * 예전에 공유된 상품 링크(`?round=`)가 깨지지 않게 하는 보조 조회다. roundId가 null이면 부르지 않는다.
 */
export function usePublicSaleRound(
  storeId: string | null,
  roundId: string | null,
): PublicSaleRoundLookup & { refetch: () => void } {
  const [lookup, setLookup] = useState<{
    key: string;
    round: PublicSaleRound | null;
    error: string | null;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const refetch = useCallback(() => {
    setLookup(null);
    setAttempt((count) => count + 1);
  }, []);
  const key = storeId && roundId ? `${storeId}/${roundId}` : null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt는 다시 읽기 신호다.
  useEffect(() => {
    if (!storeId || !roundId || !key) return;
    let active = true;
    void fetchPublicSaleRound(storeId, roundId).then(
      (round) => {
        if (active) setLookup({ key, round, error: null });
      },
      (error: unknown) => {
        if (active) setLookup({ key, round: null, error: saleRoundsErrorMessage(error) });
      },
    );
    return () => {
      active = false;
    };
  }, [storeId, roundId, key, attempt]);

  if (!key) return { status: 'idle', round: null, refetch };
  if (lookup?.key !== key) return { status: 'loading', round: null, refetch };
  if (lookup.error !== null) return { status: 'error', round: null, error: lookup.error, refetch };
  return lookup.round
    ? { status: 'ready', round: lookup.round, refetch }
    : { status: 'missing', round: null, refetch };
}

const ROUND_BOUNDARY_REFETCH_WINDOW_MS = 24 * 60 * 60 * 1000;
const ROUND_BOUNDARY_GRACE_MS = 1000;
const ROUND_BOUNDARY_JITTER_MS = 3000;
/** 경계가 지났는데 서버가 아직 이전 상태일 때의 확인 간격. 경계 뒤 지난 시간이 길수록 늘리고 마지막 값에서 계속한다. */
const ROUND_BOUNDARY_LATE_RETRIES = [
  { untilElapsedMs: 4_000, delayMs: 2_000 },
  { untilElapsedMs: 10_000, delayMs: 4_000 },
  { untilElapsedMs: 20_000, delayMs: 8_000 },
];
const ROUND_BOUNDARY_LATE_RETRY_MAX_MS = 15_000;
/** 기기 시계가 느려도 열린 것을 알도록 주문 시작 전부터 미리 확인하는 구간과 간격. */
const ROUND_OPENING_WATCH_WINDOW_MS = 5 * 60 * 1000;
const ROUND_OPENING_WATCH_INTERVAL_MS = 30_000;
/** 자리가 나면 다시 열리는 회차(자리 참·상품 품절)를 확인하는 간격. */
const ROUND_FULL_WATCH_INTERVAL_MS = 60_000;
/** 화면에 돌아왔을 때 이만큼 지난 정보는 바로 다시 읽는다. */
const ROUND_RETURN_REFETCH_AFTER_MS = 30_000;

type RoundWatch = Pick<SaleRound, 'status' | 'schedule' | 'closeReason'> & {
  items?: ReadonlyArray<Pick<SaleRoundItem, 'status'>>;
};

/** 회차 상태가 시간으로 바뀌는 시각: 판매 예정은 주문 시작, 판매 중은 주문 마감. 없으면 null. */
function roundBoundaryMillis(round: Pick<SaleRound, 'status' | 'schedule'>): number | null {
  const at =
    round.status === 'SCHEDULED'
      ? round.schedule?.orderOpenAt
      : round.status === 'OPEN'
        ? round.schedule?.orderCloseAt
        : null;
  const millis = typeof at === 'string' ? Date.parse(at) : Number.NaN;
  return Number.isFinite(millis) ? millis : null;
}

function boundaryWait(
  round: RoundWatch,
  nowMillis: number,
  lastFetchStartedAt: number,
): number | null {
  const boundary = roundBoundaryMillis(round);
  if (boundary === null) return null;
  const until = boundary - nowMillis;
  if (until > ROUND_BOUNDARY_REFETCH_WINDOW_MS) return null;
  if (until > 0) {
    const atBoundary = until + ROUND_BOUNDARY_GRACE_MS;
    if (round.status !== 'SCHEDULED') return atBoundary;
    return until > ROUND_OPENING_WATCH_WINDOW_MS
      ? until - ROUND_OPENING_WATCH_WINDOW_MS
      : Math.min(atBoundary, ROUND_OPENING_WATCH_INTERVAL_MS);
  }
  if (!(lastFetchStartedAt >= boundary)) return ROUND_BOUNDARY_GRACE_MS;
  return (
    ROUND_BOUNDARY_LATE_RETRIES.find((step) => -until < step.untilElapsedMs)?.delayMs ??
    ROUND_BOUNDARY_LATE_RETRY_MAX_MS
  );
}

/** 결제하지 않은 자리가 풀리면 다시 살 수 있는 회차인지: 자리가 모두 찼거나, 판매 중인데 품절 상품이 있다. */
function canReopen(round: RoundWatch, nowMillis: number): boolean {
  if (isRoundFull(round, nowMillis)) return true;
  return round.status === 'OPEN' && (round.items ?? []).some((item) => item.status === 'SOLD_OUT');
}

/**
 * 새로고침 없이 상태가 바뀌도록 다시 조회할 지연(ms). 필요 없으면 null. 늘 0~3초를 흩뿌린다(열린 탭이 같은 순간에
 * 몰리지 않게).
 * - 주문 시작·마감 전: 경계 1초 뒤. 예정 회차는 시작 5분 전부터 30초마다도 확인한다(느린 기기 시계).
 *   24시간보다 먼 경계는 예약하지 않는다(다시 들어오거나 화면에 돌아올 때 다시 계산).
 * - 경계 뒤인데 서버가 아직 이전 상태(빠른 기기 시계): 2·4·8·15초로 늘리고 바뀔 때까지 15초마다.
 * - 자리가 모두 찬 회차, 품절 상품이 있는 판매 중 회차: 1분마다.
 */
export function roundBoundaryRefetchDelay(
  rounds: ReadonlyArray<RoundWatch>,
  nowMillis: number,
  lastFetchStartedAt: number,
  random: () => number = Math.random,
): number | null {
  if (!Number.isFinite(nowMillis)) return null;
  const waits = rounds.flatMap((round) => [
    boundaryWait(round, nowMillis, lastFetchStartedAt),
    canReopen(round, nowMillis) ? ROUND_FULL_WATCH_INTERVAL_MS : null,
  ]);
  const wait = Math.min(...waits.filter((value) => value !== null));
  if (!Number.isFinite(wait)) return null;
  const spread = Math.min(Math.max(random(), 0), 1) * ROUND_BOUNDARY_JITTER_MS;
  return Math.floor(wait + spread);
}

export function useSaleRounds(storeId: string | null): UseSaleRoundsResult {
  const [state, setState] = useState<SaleRoundsState>(createLoadingSaleRoundsState);
  const [visibilityTick, setVisibilityTick] = useState(0);
  const requestId = useRef(0);
  const scopeRef = useRef<string | null>(storeId);
  const lastFetchStartedAt = useRef(Number.NaN);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    const target = storeId;
    scopeRef.current = target;
    const currentRequestId = ++requestId.current;
    if (!target) {
      setState(createEmptySaleRoundsState());
      return () => {
        requestId.current += 1;
      };
    }

    // Scope 진입은 이전 scope 잔재를 무효화한다: 빈 loading으로 리셋한다.
    setState(createLoadingSaleRoundsState());
    lastFetchStartedAt.current = Date.now();
    void (async () => {
      const nextState = await loadPublicSaleRoundsState(target);
      if (requestId.current === currentRequestId && scopeRef.current === target) {
        setState(nextState);
      }
    })();
    return () => {
      requestId.current += 1;
    };
  }, [storeId]);

  const reload = useCallback(
    (quiet: boolean) => {
      const target = storeId;
      if (!target) {
        scopeRef.current = target;
        ++requestId.current;
        setState(createEmptySaleRoundsState());
        return;
      }

      // 동일 scope refresh는 이전 성공 데이터를 보존한다.
      // scope가 바뀌는 동안의 호출은 loading으로 리셋해 이전 store 노출을 막는다.
      const snapshot = stateRef.current;
      const sameScope = scopeRef.current === target;
      const canRecover = sameScope && hasRecoverableSaleRoundsData(snapshot);
      // 저절로 하는 조회는 화면에 알리지 않고, 실패하면 보이던 내용을 그대로 두고 다음 때에 다시 읽는다.
      const keepsScreen =
        quiet &&
        sameScope &&
        (snapshot.status === 'success' ||
          snapshot.status === 'empty' ||
          snapshot.status === 'stale');
      const currentRequestId = ++requestId.current;
      if (!keepsScreen) {
        setState(
          canRecover ? createRefreshingSaleRoundsState(snapshot) : createLoadingSaleRoundsState(),
        );
      }
      lastFetchStartedAt.current = Date.now();
      void (async () => {
        const nextState = await loadPublicSaleRoundsState(target, { fresh: true });
        if (requestId.current !== currentRequestId || scopeRef.current !== target) return;
        if (nextState.status === 'error' && keepsScreen) {
          setState({ ...snapshot });
          return;
        }
        if (nextState.status === 'error' && canRecover) {
          setState(createStaleSaleRoundsState(snapshot, nextState.error));
          return;
        }
        setState(nextState);
      })();
    },
    [storeId],
  );
  const refetch = useCallback(() => reload(false), [reload]);

  // 화면에 돌아오면(탭 전환·앱 복귀) 오래된 정보는 바로 다시 읽고, 방금 읽은 정보면 다음 조회 때만 다시 계산한다.
  useEffect(() => {
    if (typeof document === 'undefined' || !storeId) return;
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const age = Date.now() - lastFetchStartedAt.current;
      if (age >= 0 && age < ROUND_RETURN_REFETCH_AFTER_MS) setVisibilityTick((tick) => tick + 1);
      else reload(true);
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [storeId, reload]);

  // 표시 중인 회차의 상태가 바뀔 만한 때 다시 조회해 새로고침 없이 판매 상태를 바꾼다.
  useEffect(() => {
    // visibilityTick은 화면 복귀 때 이 계산을 다시 하게 하는 의도적인 트리거다.
    void visibilityTick;
    if (state.status === 'loading' || state.status === 'refreshing') return;
    const delay = roundBoundaryRefetchDelay(state.rounds, Date.now(), lastFetchStartedAt.current);
    if (delay === null) return;
    const timer = setTimeout(() => {
      // 숨은 탭은 부르지 않고 화면에 돌아올 때 위에서 다시 조회한다.
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      reload(true);
    }, delay);
    return () => clearTimeout(timer);
  }, [state, visibilityTick, reload]);

  // 매장을 막 알게 된(또는 바꾼) 첫 그리기에는 아직 이전 매장의 상태다. 그것을 "회차 없음"으로 보이지 않게 불러오는 중으로 본다.
  if (storeId && scopeRef.current !== storeId) {
    return { ...createLoadingSaleRoundsState(), refetch };
  }
  return { ...state, refetch };
}
