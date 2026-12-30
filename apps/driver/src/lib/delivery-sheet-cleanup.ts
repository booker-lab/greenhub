/**
 * 배송표가 있는 버전에서 이 버전으로 되돌렸을 때, 휴대폰에 받아 둔 배송표를 지운다.
 *
 * 이 버전에는 배송표를 읽거나 지우는 화면이 없어, 두면 손님 정보가 계속 남는다. 앱을 열 때마다 저장소를 통째로 지우고,
 * 없으면 아무 일도 하지 않는다. 배송표가 있는 버전을 합칠 때는 이 파일과 providers.tsx의 호출을 함께 지운다.
 */
export const DELIVERY_SHEET_DB_NAME = 'greenhub-driver-delivery-sheet';

export function deleteLeftoverDeliverySheet(factory?: Pick<IDBFactory, 'deleteDatabase'>): void {
  try {
    (factory ?? window.indexedDB)?.deleteDatabase(DELIVERY_SHEET_DB_NAME);
  } catch {
    // 저장소를 쓸 수 없는 휴대폰에는 지울 것도 없다.
  }
}
