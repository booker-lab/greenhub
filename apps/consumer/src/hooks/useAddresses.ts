'use client';

import { useState, useEffect, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import type { SavedAddress } from '@greenhub/shared';
import { getApiBaseUrl } from '@/lib/api-base-url';
import { customerLoadErrorMessage } from '@/lib/load-error-message';
import { settleRequestFailure } from '@/lib/request-failure';

const API_URL = getApiBaseUrl();

export interface AddressFormData {
  label: string;
  address: string;
  addressDetail: string;
  zipCode: string;
}

interface UseAddressesResult {
  addresses: SavedAddress[];
  loading: boolean;
  error: string | null;
  addAddress: (data: AddressFormData) => Promise<void>;
  updateAddress: (id: string, data: AddressFormData) => Promise<void>;
  deleteAddress: (id: string) => Promise<void>;
  setDefaultAddress: (id: string) => Promise<void>;
  refetch: () => void;
}

export function useAddresses(): UseAddressesResult {
  const { data: session, status } = useSession();
  const [addresses, setAddresses] = useState<SavedAddress[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const token = session?.user?.accessToken;
  const [activeToken, setActiveToken] = useState(token);

  if (activeToken !== token) {
    setActiveToken(token);
    setAddresses([]);
    setError(null);
    setLoading(Boolean(token));
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: tick is an intentional manual-refetch trigger for authoritative GET /auth/me reread
  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);

    async function fetchAddresses() {
      try {
        const res = await fetch(`${API_URL}/auth/me`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (cancelled) return;
        if (!res.ok) throw new Error(`조회 오류: ${res.status}`);
        const data = await res.json();
        setAddresses(data.savedAddresses ?? []);
        setError(null);
      } catch (e: unknown) {
        if (cancelled) return;
        // 화면에는 상태 코드·브라우저 원문 대신 고객 문구를 넘긴다.
        setError(customerLoadErrorMessage(e, '배송지를'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchAddresses();
    return () => {
      cancelled = true;
    };
  }, [token, tick]);

  // 저장·삭제를 보내고 목록을 다시 읽는다. 실패하면 손님 문구를 던진다. 응답만 잃은 요청은 이미 저장됐을 수 있어
  // 실패해도 다시 읽는다.
  const send = useCallback(
    async (path: string, init: { method: string; body?: string }, failedMessage: string) => {
      const reread = () => setTick((t) => t + 1);
      let res: Response;
      try {
        res = await fetch(`${API_URL}/auth/me/addresses${path}`, {
          ...init,
          headers: {
            ...(init.body ? { 'Content-Type': 'application/json' } : {}),
            Authorization: `Bearer ${token}`,
          },
        });
      } catch (error: unknown) {
        throw new Error(settleRequestFailure({ error, message: failedMessage, reread }));
      }
      if (!res.ok) {
        throw new Error(
          settleRequestFailure({ httpStatus: res.status, message: failedMessage, reread }),
        );
      }
      reread();
    },
    [token],
  );

  const addAddress = useCallback(
    (data: AddressFormData) =>
      send(
        '',
        { method: 'POST', body: JSON.stringify(data) },
        '배송지를 추가하지 못했어요. 잠시 후 다시 시도해 주세요.',
      ),
    [send],
  );

  const updateAddress = useCallback(
    (id: string, data: AddressFormData) =>
      send(
        `/${id}`,
        { method: 'PATCH', body: JSON.stringify(data) },
        '배송지를 수정하지 못했어요. 잠시 후 다시 시도해 주세요.',
      ),
    [send],
  );

  const deleteAddress = useCallback(
    (id: string) =>
      send(
        `/${id}`,
        { method: 'DELETE' },
        '배송지를 삭제하지 못했어요. 잠시 후 다시 시도해 주세요.',
      ),
    [send],
  );

  const setDefaultAddress = useCallback(
    (id: string) =>
      send(
        `/${id}/default`,
        { method: 'PATCH' },
        '기본 배송지로 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.',
      ),
    [send],
  );

  return {
    addresses,
    // 로그인을 확인하는 동안에는 배송지가 없는 것이 아니라 아직 모르는 것이다.
    loading: loading || status === 'loading',
    error,
    addAddress,
    updateAddress,
    deleteAddress,
    setDefaultAddress,
    refetch: () => setTick((t) => t + 1),
  };
}
