'use client';

import type {
  OwnReview,
  ProductReviewsResponse,
  ReviewSummary,
  StorePublicProfile,
} from '@greenhub/shared';
import { signIn, useSession } from 'next-auth/react';
import { useCallback, useEffect, useState } from 'react';
import {
  fetchOrderReviews,
  fetchProductReviews,
  fetchRestockSubscriptions,
  fetchStoreReviewStats,
  setRestockSubscription,
} from '@/lib/benchmark-api';
import { customerLoadErrorMessage } from '@/lib/load-error-message';
import type { Load } from '@/lib/load-state';
import {
  classifyStoreProfileFailure,
  fetchPublicStoreProfile,
  storeProfileFailureMessage,
} from '@/lib/public-store-profile';
import { readRoundWish, ROUND_WISH_CHANGE_EVENT, toggleRoundWish } from '@/lib/round-wishlist';

// 팔도감 벤치마킹 비교 기능의 화면 상태. enabled=false면 요청을 보내지 않는다.

function useAccessToken(): { token: string | null; status: 'loading' | 'authenticated' | 'unauthenticated' } {
  const { data, status } = useSession();
  return { token: data?.user?.accessToken ?? null, status };
}

/**
 * 조회 하나의 값과 상태(불러오는 중·실패·다시 읽기). key가 null이면 부르지 않는다.
 * 답은 그 key의 것일 때만 쓰므로, key가 바뀐 첫 그리기도 불러오는 중이다.
 */
function useLoad<T>(
  key: string | null,
  request: (key: string) => Promise<T>,
  failure: (error: unknown) => { message: string; retry: boolean },
): Load & { value: T | null } {
  const [answer, setAnswer] = useState<{
    key: string;
    value: T | null;
    failure: { message: string; retry: boolean } | null;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const refetch = useCallback(() => {
    setAnswer(null);
    setAttempt((count) => count + 1);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt는 다시 읽기 신호이고, request·failure는 그때의 최신 것을 쓴다.
  useEffect(() => {
    if (key === null) return;
    let active = true;
    request(key)
      .then((value) => {
        if (active) setAnswer({ key, value, failure: null });
      })
      .catch((error: unknown) => {
        if (active) setAnswer({ key, value: null, failure: failure(error) });
      });
    return () => {
      active = false;
    };
  }, [key, attempt]);

  const current = answer?.key === key ? answer : null;
  return {
    value: current?.value ?? null,
    loading: key !== null && !current,
    error: current?.failure?.message ?? null,
    refetch: current?.failure && !current.failure.retry ? undefined : refetch,
  };
}

function reviewFailure(error: unknown) {
  return { message: customerLoadErrorMessage(error, '후기를'), retry: true };
}

/** 판매자 공개 소개까지 담긴 스토어 프로필과 조회 상태. 없는 가게는 다시 읽어도 같아 다시 읽기를 주지 않는다. */
export function useStoreProfileLoad(storeId: string | null, enabled = true) {
  const { value, ...load } = useLoad(
    enabled ? storeId : null,
    (id) => fetchPublicStoreProfile(id),
    (error) => {
      const kind = classifyStoreProfileFailure(error);
      return { message: storeProfileFailureMessage(kind), retry: kind === 'error' };
    },
  );
  return { profile: value, load };
}

/** 없어도 화면이 되는 곳에서 쓰는 스토어 프로필. 불러오는 중이거나 실패하면 null이다. */
export function useStoreProfile(storeId: string | null, enabled = true): StorePublicProfile | null {
  return useStoreProfileLoad(storeId, enabled).profile;
}

export function useReviewStats(storeId: string | null, enabled: boolean) {
  const [stats, setStats] = useState<Record<string, ReviewSummary>>({});
  useEffect(() => {
    if (!enabled || !storeId) return;
    let active = true;
    fetchStoreReviewStats(storeId)
      .then((value) => {
        if (active) setStats(value ?? {});
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [enabled, storeId]);
  return stats;
}

/** 상품 후기와 조회 상태. 실패를 후기 0건으로 바꾸지 않는다. */
export function useProductReviews(productId: string | null, enabled: boolean) {
  const { value, ...load } = useLoad<ProductReviewsResponse>(
    enabled ? productId : null,
    fetchProductReviews,
    reviewFailure,
  );
  return { reviews: value, load };
}

/** 주문 하나에 내가 쓴 후기와 조회 상태. 로그인 토큰이 새로 바뀌어도 다시 읽지 않아 쓰던 후기가 남는다. */
export function useOrderReviews(orderId: string, token: string) {
  const { value, ...load } = useLoad<OwnReview[]>(
    orderId,
    (id) => fetchOrderReviews(id, token),
    reviewFailure,
  );
  return { reviews: value, load };
}

/**
 * 다음 회차 알림 신청 목록. 로그인하지 않았으면 toggle이 로그인으로 보낸다.
 */
export function useRestockSubscriptions(enabled: boolean) {
  const { token, status } = useAccessToken();
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const [pending, setPending] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !token) {
      setIds(new Set());
      return;
    }
    let active = true;
    fetchRestockSubscriptions(token)
      .then((list) => {
        if (active) setIds(new Set(list ?? []));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [enabled, token]);

  const toggle = useCallback(
    async (productId: string): Promise<'login' | 'on' | 'off' | 'error'> => {
      if (!token) {
        if (status !== 'loading') {
          void signIn(undefined, { callbackUrl: window.location.pathname + window.location.search });
        }
        return 'login';
      }
      const next = !ids.has(productId);
      setPending(productId);
      try {
        await setRestockSubscription(token, productId, next);
        setIds((current) => {
          const copy = new Set(current);
          if (next) copy.add(productId);
          else copy.delete(productId);
          return copy;
        });
        return next ? 'on' : 'off';
      } catch {
        return 'error';
      } finally {
        setPending(null);
      }
    },
    [ids, status, token],
  );

  return { ids, toggle, pending, signedIn: Boolean(token) };
}

function browserStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/**
 * 이번 회차 찜(wishlist). 로그인 없이 이 브라우저에만, 이 회차에만 남는다.
 * 같은 화면의 다른 찜 버튼도 함께 바뀌도록 변경을 알린다.
 */
export function useRoundWishlist(roundId: string | null, enabled: boolean) {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    if (!enabled || !roundId) {
      setIds(new Set());
      return;
    }
    const sync = () => setIds(new Set(readRoundWish(browserStorage(), roundId)));
    sync();
    window.addEventListener(ROUND_WISH_CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(ROUND_WISH_CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [enabled, roundId]);

  const toggle = useCallback(
    (productId: string) => {
      if (!enabled || !roundId) return;
      setIds(new Set(toggleRoundWish(browserStorage(), roundId, productId)));
      window.dispatchEvent(new Event(ROUND_WISH_CHANGE_EVENT));
    },
    [enabled, roundId],
  );

  return { ids, toggle };
}
