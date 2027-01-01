import type { SaleRoundSchedule } from '@greenhub/shared';
import type { Dispatch, SetStateAction } from 'react';
import { defaultRoundName, nextRoundSchedule } from './new/new-round.logic';

export type CopyFormField = 'name' | 'orderOpenAt' | 'orderCloseAt';

/** 이전 회차 복사 모달 입력칸의 onChange. */
export function copyFormFieldChange<T extends Record<CopyFormField, string>>(
  setForm: Dispatch<SetStateAction<T | null>>,
  field: CopyFormField,
) {
  return (event: { currentTarget: { value: string } }) => {
    // React는 핸들러가 끝나면 event.currentTarget을 null로 되돌리고, 갱신 함수는 그 뒤(렌더 때)에 돌 수 있다.
    // 갱신 함수 안에서 읽으면 "Cannot read properties of null (reading 'value')"가 나므로 값을 먼저 읽는다.
    const value = event.currentTarget.value;
    setForm((current) => (current ? { ...current, [field]: value } : current));
  };
}

/**
 * 이전 회차 복사 모달에 채우는 값. 새 회차와 같은 다음 일정을 쓰므로 주문 시작이 이미 지난 시각이 되지 않는다.
 * 아직 주문을 받는 회차를 복사하면 그 회차가 마감된 뒤의 주기를 고른다.
 * 마감과 배송 사이의 간격은 복사할 때 원래 회차 것을 옮기므로 이름도 그 배송일로 짓는다.
 */
export function copyRoundDefaults(source: SaleRoundSchedule, now: Date) {
  const sourceCloseMs = Date.parse(source.orderCloseAt);
  const next = nextRoundSchedule(new Date(Math.max(now.getTime(), sourceCloseMs)));
  const deliveryStartMs =
    Date.parse(next.orderCloseAt) + Date.parse(source.deliveryStartAt) - sourceCloseMs;
  return {
    name: defaultRoundName({ ...next, deliveryStartAt: new Date(deliveryStartMs).toISOString() }),
    orderOpenAt: next.orderOpenAt,
    orderCloseAt: next.orderCloseAt,
  };
}
