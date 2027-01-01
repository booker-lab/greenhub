'use client';

import type { AdminWorkQueue } from '@greenhub/shared';
import { createContext, useContext } from 'react';
import type { AdminWorkCounts } from './workQueue';

// 어드민 틀이 읽은 "처리할 일"을 화면도 함께 쓰게 하는 통로 — 같은 조회를 화면에서 다시 하지 않는다.
// AdminShell이 값을 넣고, 첫 화면(전체)·주문·기사(건수)·주문 찾기(넘겨받은 주문번호)가 읽는다.
export interface AdminWorkValue {
  queue: AdminWorkQueue | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<string | null>;
  /** 마지막 읽기가 실패했거나 아직 읽지 못했으면 비어 있다(모르는 값을 0으로 쓰지 않는다). */
  counts: Partial<AdminWorkCounts>;
  /** 처리할 일에서 넘긴 주문번호. 주소에 싣지 않고 메모리로만 넘긴다. */
  orderSearch: string | null;
  openOrderSearch: (orderNumber: string) => void;
}

export const AdminWorkContext = createContext<AdminWorkValue>({
  queue: null,
  loading: true,
  error: null,
  reload: async () => null,
  counts: {},
  orderSearch: null,
  openOrderSearch: () => {},
});

export function useAdminWork(): AdminWorkValue {
  return useContext(AdminWorkContext);
}
