import type { SaleRound, SaleRoundSchedule } from '@greenhub/shared';
import type { Dispatch, SetStateAction } from 'react';
import { parseKstDateTimeInput, toKstDateTimeInput } from './[id]/RoundForm.logic';
import {
  defaultRoundName,
  describeShortenedOrderPeriod,
  nextCycleSchedule,
} from './new/new-round.logic';

export type CopyFormField = 'name' | 'orderOpenAt' | 'orderCloseAt';

export interface CopyFormState<T extends Pick<SaleRound, 'schedule'>> {
  source: T;
  /** 판매자가 적은 이름. null이면 배송일로 지은 이름을 쓴다. */
  name: string | null;
  orderOpenAt: string;
  orderCloseAt: string;
  /** 주문 시작을 지난 회차와 다르게 채웠을 때의 안내. */
  shortenedNotice: string | null;
}

/** 이전 회차 복사 창의 처음 값. 일정은 요일과 시각 그대로 다음 주기로 옮긴다. */
export function createCopyForm<T extends Pick<SaleRound, 'schedule'>>(
  source: T,
  now: Date,
): CopyFormState<T> {
  const next = nextCycleSchedule(source.schedule, now);
  return {
    source,
    name: null,
    orderOpenAt: toKstDateTimeInput(next.orderOpenAt),
    orderCloseAt: toKstDateTimeInput(next.orderCloseAt),
    shortenedNotice: describeShortenedOrderPeriod(source.schedule, next.orderOpenAt),
  };
}

/** 주문 시작·마감만 바꾸고 마감 뒤 경매·배송 간격은 원래 회차를 따른다. 만들 수 없는 일정이면 null. */
export function buildCopiedSchedule(
  source: SaleRoundSchedule,
  orderOpenAtInput: string,
  orderCloseAtInput: string,
): SaleRoundSchedule | null {
  const orderOpenAt = parseKstDateTimeInput(orderOpenAtInput);
  const orderCloseAt = parseKstDateTimeInput(orderCloseAtInput);
  const sourceCloseAt = Date.parse(source.orderCloseAt);
  const auctionOffset = Date.parse(source.auctionAt) - sourceCloseAt;
  const deliveryStartOffset = Date.parse(source.deliveryStartAt) - sourceCloseAt;
  const deliveryEndOffset = Date.parse(source.deliveryEndAt) - sourceCloseAt;

  if (
    orderOpenAt === null ||
    orderCloseAt === null ||
    orderOpenAt >= orderCloseAt ||
    auctionOffset < 0 ||
    deliveryStartOffset < auctionOffset ||
    deliveryEndOffset <= deliveryStartOffset
  ) {
    return null;
  }

  const afterClose = (offset: number) => new Date(Date.parse(orderCloseAt) + offset).toISOString();
  return {
    orderOpenAt,
    orderCloseAt,
    auctionAt: afterClose(auctionOffset),
    deliveryStartAt: afterClose(deliveryStartOffset),
    deliveryEndAt: afterClose(deliveryEndOffset),
    timezone: 'Asia/Seoul',
  };
}

/** 복사한 회차의 이름. 직접 적지 않았으면 새 배송일로 짓고, 일정이 아직 맞지 않으면 비운다. */
export function copiedRoundName(form: CopyFormState<Pick<SaleRound, 'schedule'>>): string {
  if (form.name !== null) return form.name;
  const schedule = buildCopiedSchedule(form.source.schedule, form.orderOpenAt, form.orderCloseAt);
  return schedule ? defaultRoundName(schedule) : '';
}

/** 이전 회차 복사 모달 입력칸의 onChange. */
export function copyFormFieldChange<T extends { [field in CopyFormField]: string | null }>(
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
