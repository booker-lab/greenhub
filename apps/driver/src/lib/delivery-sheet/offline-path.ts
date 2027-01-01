/** 신호가 없어 화면을 받지 못하면 서비스 워커가 대신 보이는 화면(next.config.ts의 fallbacks.document와 같다). */
export const OFFLINE_SHEET_PATH = '/offline-sheet';

/**
 * 오늘 배송표를 쓰는가. false로 빌드하면 카드와 신호가 없을 때의 화면이 나오지 않고, 받아 둔 것이 있으면 앱을 열 때 지운다.
 * 배송 목록·상세·사진은 그대로다.
 */
export const DELIVERY_SHEET_ENABLED: boolean = true;
