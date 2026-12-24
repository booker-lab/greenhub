import {
  isOrderAcquisitionSource,
  type Order,
  type OrderAcquisitionSource,
} from '@greenhub/shared';

/** 손님이 온 곳의 화면 이름. 회차 공유 링크와 주문 상세가 같이 쓴다. */
export const ACQUISITION_SOURCE_LABEL: Record<OrderAcquisitionSource, string> = {
  carrot: '당근',
  instagram: '인스타그램',
  kakao: '카카오톡 채널',
  direct: '직접 방문',
  unknown: '알 수 없음',
};

/**
 * 주문 상세의 "온 곳". 판매자 응답은 `acquisitionSource` 하나만 싣고, 관리자 겸직 계정은 주문 원문을 받아
 * `acquisition.source`에 있다. 값이 없거나(예전 API·예전 주문) 모르는 값이면 "알 수 없음"이다.
 */
export function orderAcquisitionLabel(
  order: Pick<Order, 'acquisitionSource' | 'acquisition'>,
): string {
  const source = order.acquisitionSource ?? order.acquisition?.source;
  return ACQUISITION_SOURCE_LABEL[isOrderAcquisitionSource(source) ? source : 'unknown'];
}
