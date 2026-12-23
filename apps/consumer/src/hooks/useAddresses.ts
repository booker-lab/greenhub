'use client';

import { useState, useEffect, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import type { SavedAddress } from '@greenhub/shared';
import { getApiBaseUrl } from '@/lib/api-base-url';
import { customerLoadErrorMessage } from '@/lib/load-error-message';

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
  const { data: session } = useSession();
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

  const addAddress = useCallback(
    async (data: AddressFormData) => {
      const res = await fetch(`${API_URL}/auth/me/addresses`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error('배송지를 추가하지 못했어요. 잠시 후 다시 시도해 주세요.');
      setTick((t) => t + 1);
    },
    [token],
  );

  const updateAddress = useCallback(
    async (id: string, data: AddressFormData) => {
      const res = await fetch(`${API_URL}/auth/me/addresses/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error('배송지를 수정하지 못했어요. 잠시 후 다시 시도해 주세요.');
      setTick((t) => t + 1);
    },
    [token],
  );

  const deleteAddress = useCallback(
    async (id: string) => {
      const res = await fetch(`${API_URL}/auth/me/addresses/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('배송지를 삭제하지 못했어요. 잠시 후 다시 시도해 주세요.');
      setTick((t) => t + 1);
    },
    [token],
  );

  const setDefaultAddress = useCallback(
    async (id: string) => {
      const res = await fetch(`${API_URL}/auth/me/addresses/${id}/default`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('기본 배송지로 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.');
      setTick((t) => t + 1);
    },
    [token],
  );

  return {
    addresses,
    loading,
    error,
    addAddress,
    updateAddress,
    deleteAddress,
    setDefaultAddress,
    refetch: () => setTick((t) => t + 1),
  };
}
