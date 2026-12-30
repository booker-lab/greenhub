/**
 * 밤 시간 손님 알림 규칙의 시간대(2026-12-25 사용자 결정). API와 기사 앱이 함께 쓴다.
 * 서울 21:00~07:00에는 배송 시작 알림을 보내지 않는다. 알림마다 어떻게 하는지는
 * docs/specs/api/notifications.md "밤 시간 고객 알림"이 소유한다.
 */
export declare const NIGHT_NOTICE_START_HOUR = 21;
export declare const NIGHT_NOTICE_END_HOUR = 7;
/** 그 시각이 밤 시간(서울 21:00~07:00)인가. */
export declare function isNightNoticeTime(nowMs: number): boolean;
//# sourceMappingURL=night-notice.d.ts.map