// 정산 상태 타입·라벨·색 SSOT = @greenhub/shared (F-1/S4). 셀러 로컬 정의 제거 후 re-export.

export type { SettlementStatus } from '@greenhub/shared';
export { SETTLEMENT_STATUSES, STATUS_COLOR, STATUS_LABEL } from '@greenhub/shared';

import type { SettlementPayoutState, SettlementStatus } from '@greenhub/shared';
import { SETTLEMENT_STATUSES, STATUS_LABEL } from '@greenhub/shared';

export type SettlementTab = 'summary' | 'period' | 'orders';

// [주문별 상세] status 필터 탭 키. 'all'(전체) + SSOT 4상태. 신규 라벨/색 정의 0 (T1).
export type SettlementFilterKey = 'all' | SettlementStatus;

export const SETTLEMENT_FILTER_TABS: { key: SettlementFilterKey; label: string }[] = [
  { key: 'all', label: '전체' },
  ...SETTLEMENT_STATUSES.map((s) => ({ key: s, label: STATUS_LABEL[s] })),
];

export interface Settlement {
  id: string;
  orderId: string;
  /** 2026-10 이후 생성된 정산만 있다. */
  orderNumber?: string | null;
  /** 회차 주문의 정산에만 있다. 옛 정산은 없거나 null이다. */
  roundId?: string | null;
  totalAmount: number;
  platformFee: number;
  netAmount: number;
  status: SettlementStatus;
  // settledAt 직렬화 형태가 호출 경로마다 다름(#CL-46): API TimestampInterceptor=ISO 문자열,
  // Firestore raw 직렬화=`{ _seconds }`. toDateStr/toISO가 둘 다 처리.
  settledAt: string | { _seconds: number };
  paidAt?: unknown;
  /** 입금할 수 있는 상태와 첫날(Q77). 이 칸을 모르는 이전 API의 응답에는 없다. */
  payoutState?: SettlementPayoutState | null;
  payableDate?: string | null;
}

/** 목록 조회 조건. 더 보기도 같은 조건으로 이어 받는다. */
export interface SettlementListQuery {
  from?: string;
  to?: string;
  status?: SettlementStatus;
}

/**
 * GET /stores/:storeId/settlements 응답. hasMore·nextCursor는 페이지 나눔을 지원하는 API만 보낸다
 * (없으면 이번 응답이 전부).
 */
export interface SettlementListResponse {
  settlements?: Settlement[];
  total?: number;
  hasMore?: boolean;
  nextCursor?: string | null;
}

export interface SettlementPage {
  settlements: Settlement[];
  hasMore: boolean;
  nextCursor: string | null;
}

export const TABS: { key: SettlementTab; label: string }[] = [
  { key: 'summary', label: '요약' },
  { key: 'period', label: '기간별 조회' },
  { key: 'orders', label: '주문별 상세' },
];
