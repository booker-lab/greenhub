// 운영 알림이 여는 판매자 앱(어드민 포함) 화면. 실제로 있는 주소만 적는다.
// 화면 주소를 바꾸면 이미 보낸 알림의 링크도 끊기므로 여기 적힌 주소를 함께 확인한다(ops-alert.spec.ts).
export type OpsAlertLink = { label: string; path: `/${string}` };

export const OPS_ALERT_LINKS = {
  home: { label: '판매자 홈', path: '/' },
  operations: { label: '운영 확인', path: '/operations' },
  orders: { label: '주문 목록', path: '/orders' },
  adminSettlements: { label: '정산', path: '/admin/settlements' },
  adminUsers: { label: '고객 목록', path: '/admin/users' },
} as const satisfies Record<string, OpsAlertLink>;

/** 회차 상세 링크. */
export function saleRoundAlertLink(roundId: string): OpsAlertLink {
  return { label: '회차 보기', path: `/sale-rounds/${encodeURIComponent(roundId)}` };
}

/** 주문 상세 링크. 주문 ID가 없으면 `fallback` 목록으로 잇는다. */
export function orderAlertLink(
  orderId: unknown,
  fallback: OpsAlertLink = OPS_ALERT_LINKS.orders,
): OpsAlertLink {
  if (typeof orderId !== 'string' || !orderId.trim()) return fallback;
  return { label: '주문 보기', path: `/orders/${encodeURIComponent(orderId)}` };
}
