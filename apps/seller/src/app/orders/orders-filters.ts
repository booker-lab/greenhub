import {
  GROUP_LABEL,
  IN_DELIVERY_SUBFILTERS,
  type OrderGroup,
  type OrderListScope,
  type OrderListTab,
} from './_constants';
import type { InDeliverySubFilter } from './orders-view-model';

// 주문 화면의 상태 조건. 예전 다섯 탭과 하위 필터(배송 보류·거점 도착)를 탭 세 개 + 이 조건으로 옮겼다.

export interface OrdersStatusFilter {
  scope: OrderListScope;
  heldOnly: boolean;
  subFilter: InDeliverySubFilter;
}

export interface StatusFilterOption {
  key: string;
  label: string;
  filter: OrdersStatusFilter;
  /** 건수를 보일 상태 묶음. */
  group?: OrderGroup;
}

const only = (scope: OrderListScope): OrdersStatusFilter => ({
  scope,
  heldOnly: false,
  subFilter: 'ALL',
});

/** 탭을 고르면 그 탭 전체로 시작한다. */
export const tabStatusFilter = (tab: OrderListTab) => only(tab);

const all = (tab: OrderListTab): StatusFilterOption => ({
  key: 'ALL',
  label: '전체',
  filter: only(tab),
});
const group = (key: OrderGroup): StatusFilterOption => ({
  key,
  label: GROUP_LABEL[key],
  filter: only(key),
  group: key,
});

export const STATUS_FILTER_OPTIONS: Record<OrderListTab, readonly StatusFilterOption[]> = {
  TODO: [
    all('TODO'),
    group('ACTION_REQUIRED'),
    {
      key: 'HELD',
      label: '배송 보류',
      filter: { scope: 'ACTION_REQUIRED', heldOnly: true, subFilter: 'ALL' },
    },
    group('WAITING'),
  ],
  IN_DELIVERY: IN_DELIVERY_SUBFILTERS.map(({ key, label }) => ({
    key,
    label,
    filter: { scope: 'IN_DELIVERY', heldOnly: false, subFilter: key },
  })),
  ENDED: [all('ENDED'), group('DONE'), group('CANCELLED')],
};

/** 지금 조건에 맞는 항목. 없으면 그 탭의 "전체"다. */
export function currentStatusOption(
  tab: OrderListTab,
  filter: OrdersStatusFilter,
): StatusFilterOption {
  const options = STATUS_FILTER_OPTIONS[tab];
  return (
    options.find(
      (option) =>
        option.filter.scope === filter.scope &&
        option.filter.heldOnly === filter.heldOnly &&
        option.filter.subFilter === filter.subFilter,
    ) ?? options[0]
  );
}
