/**
 * 정산(Settlement) 공유 타입·상수 — SSOT (F-1/S4)
 *
 * 통합 전: SettlementStatus·STATUS_LABEL·STATUS_COLOR가 4곳에 따로 정의됐고
 * 라벨/색이 서로 달랐다(셀러 "정산 대기"/yellow vs 어드민 "대기"/gray).
 * → 사용자 확정: 셀러본 채택. 백엔드(타입만)·셀러·어드민 전부 여기서 import.
 *
 * 주의: 다른 *.types.ts는 타입만 export하나, 정산은 라벨/색 상수도 공유한다
 * (셀러·어드민 화면이 동일 표기를 써야 하므로). 상수는 런타임 값이라 백엔드는
 * 타입만 사용하고 라벨/색은 프론트만 import한다.
 */

import type { AdminPayoutTotal } from './admin-work-queue.types.js'

export type SettlementStatus = 'pending' | 'confirmed' | 'paid' | 'cancelled'

/** 4상태 배열 — DTO 검증(@IsIn)·집계 루프 등에서 재사용 */
export const SETTLEMENT_STATUSES: SettlementStatus[] = [
  'pending',
  'confirmed',
  'paid',
  'cancelled',
]

/** 사용자 확정값: 셀러본 라벨 채택 */
export const STATUS_LABEL: Record<SettlementStatus, string> = {
  pending: '정산 대기',
  confirmed: '확정',
  paid: '지급 완료',
  cancelled: '취소',
}

/**
 * 사용자 확정값: 셀러본 색 채택(pending=yellow).
 * 디자인 기준(파랑 안 씀·Mantine 기본 green 대신 brand)과 주문 상태 체계(진행=초록, 완료=회색)에 맞춘다.
 */
export const STATUS_COLOR: Record<SettlementStatus, string> = {
  pending: 'yellow',
  confirmed: 'brand',
  paid: 'gray',
  cancelled: 'red',
}

/**
 * 지급 전 정산의 이체 가능 상태(사용자 결정 Q77). 정산 문서에 저장하지 않고 조회할 때 계산한다.
 * - scheduled: 확정 대기. `payableDate`부터 이체할 수 있다
 * - ready: 확정됨. 지금 이체할 수 있다
 * - held: 결제사 취소·분쟁 확인이나 취소·환불이 끝나지 않아 확정·지급이 막혀 있다
 */
export type SettlementPayoutState = 'scheduled' | 'ready' | 'held'

/**
 * 정산 문서 공유 인터페이스 — 셀러·어드민 필드 합집합(N8).
 *
 * 통합 전 불일치: 셀러 `Settlement`는 storeId/paidAt/confirmedAt 누락,
 * 어드민 `AdminSettlement`는 confirmedAt 누락. 여기서 합집합으로 정의하고
 * 앱별로 일부 필드만 사용한다(차이 허용). confirmedAt은 B-1 confirm 배치가
 * set하는 신규 필드라 양쪽 다 미정의였음 → 공유 타입에 신규 포함.
 *
 * settledAt/paidAt/confirmedAt은 직렬화 형태가 호출 경로마다 달라
 * (Firestore Timestamp · { _seconds } · null) unknown으로 둔다.
 */
export interface Settlement {
  id: string
  orderId: string
  storeId?: string
  totalAmount: number
  platformFee: number
  netAmount: number
  status: SettlementStatus
  settledAt: unknown
  confirmedAt?: unknown | null
  paidAt?: unknown | null
  /** 지급 완료·취소면 null */
  payoutState?: SettlementPayoutState | null
  /**
   * 이체할 수 있게 되는 첫날(KST, YYYY-MM-DD). 약속한 입금일이 아니다.
   * `scheduled`일 때만 값이 있고, 배송 완료 시각을 읽을 수 없으면 그때도 null이다.
   */
  payableDate?: string | null
}

/** 어드민 정산 합계(`GET /admin/settlements/summary`). 거른 조건 전체를 서버가 더한다. */
export interface AdminSettlementsSummary {
  count: number
  byStatus: Record<SettlementStatus, number>
  /** 지급 대기(confirmed) 전체. 지급 보류를 포함한다. */
  payable: AdminPayoutTotal
  /**
   * 위 금액 중 지급이 막힌 것(결제사 취소·분쟁 확인, 취소·환불 진행 중). 정산 목록에서 `payoutState`가 `held`인
   * 지급 대기 줄의 합과 같다. 지금 이체할 돈은 payable - held다.
   */
  held: AdminPayoutTotal
  paid: AdminPayoutTotal
  platformFee: number
  recovery: { count: number; amount: number }
  /** 계산 상한에 닿아 일부만 더했다. 모든 합계가 같은 범위다. */
  truncated: boolean
}
