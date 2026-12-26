import type { Order, OrderStatus } from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import {
  type DateGroup,
  isArchiveTab,
  LIST_TABS,
  type OrderGroup,
  STATUS_GROUP_MAP,
  scopeIncludesGroup,
  tabOfScope,
} from './_constants';
import { currentStatusOption, STATUS_FILTER_OPTIONS, tabStatusFilter } from './orders-filters';
import { filterOrdersForView, splitProblemOrders } from './orders-view-model';

const STATUSES = Object.keys(STATUS_GROUP_MAP) as OrderStatus[];
const GROUPS = [...new Set(Object.values(STATUS_GROUP_MAP))];
const order = (status: OrderStatus, id: string = status) =>
  ({ id, status, saleType: 'normal', requestedDeliveryDate: null }) as Order;
const ALL_ORDERS = STATUSES.map((status) => order(status));

const list = (filter: ReturnType<typeof tabStatusFilter>) =>
  filterOrdersForView(ALL_ORDERS, {
    activeTab: filter.scope,
    subFilter: filter.subFilter,
    heldOnly: filter.heldOnly,
    dateRange: null,
  }).map(({ status }) => status);

describe('주문 탭 세 개', () => {
  it('모든 상태가 탭 하나에만 나온다(없어지거나 겹치는 주문이 없다)', () => {
    const seen = LIST_TABS.flatMap(({ key }) => list(tabStatusFilter(key)));
    expect(seen.toSorted()).toEqual(STATUSES.toSorted());
  });

  it('예전 다섯 탭의 목록을 조건으로 그대로 볼 수 있다', () => {
    for (const group of GROUPS) {
      const tab = tabOfScope(group);
      const expected = STATUSES.filter((status) => STATUS_GROUP_MAP[status] === group);
      expect(list({ scope: group, heldOnly: false, subFilter: 'ALL' }), group).toEqual(expected);
      expect(scopeIncludesGroup(tab, group), group).toBe(true);
      const keys = STATUS_FILTER_OPTIONS[tab].map(({ filter }) => filter.scope);
      expect(keys, group).toContain(group);
    }
  });

  it('배송 보류·거점 도착만 보는 조건을 유지한다', () => {
    const find = (tab: 'TODO' | 'IN_DELIVERY', key: string) => {
      const option = STATUS_FILTER_OPTIONS[tab].find((item) => item.key === key);
      if (!option) throw new Error(`${key} 조건이 없다`);
      return list(option.filter);
    };
    expect(find('TODO', 'HELD')).toEqual(['DELIVERY_HELD']);
    expect(find('IN_DELIVERY', 'HUB_ARRIVED')).toEqual(['HUB_ARRIVED']);
    expect(find('IN_DELIVERY', 'DELIVERING')).toEqual(['DELIVERING']);
  });

  it('할 일 탭 전체에서도 배송 보류만 켜면 보류만 남는다', () => {
    expect(list({ scope: 'TODO', heldOnly: true, subFilter: 'ALL' })).toEqual(['DELIVERY_HELD']);
  });

  it('지금 조건의 이름을 찾는다', () => {
    const held = { scope: 'ACTION_REQUIRED', heldOnly: true, subFilter: 'ALL' } as const;
    expect(currentStatusOption('TODO', held).label).toBe('배송 보류');
    expect(currentStatusOption('TODO', tabStatusFilter('TODO')).key).toBe('ALL');
    expect(currentStatusOption('IN_DELIVERY', tabStatusFilter('IN_DELIVERY')).key).toBe('ALL');
  });

  it('끝난 주문 탭은 완료·취소와 같은 날짜 기준(주문일)을 쓴다', () => {
    const archived = (['TODO', 'IN_DELIVERY', 'ENDED'] as const).filter(isArchiveTab);
    expect(archived).toEqual(['ENDED']);
    const groups = (['DONE', 'CANCELLED'] as OrderGroup[]).every(isArchiveTab);
    expect(groups).toBe(true);
  });
});

describe('문제 주문을 맨 위로', () => {
  it('취소가 멈춘 주문도 꺼내고, 처리 중인 취소는 제자리에 둔다', () => {
    const stopped = { ...order('ACCEPTED', 'a'), cancellationProgress: 'stopped' as const };
    const running = { ...order('ACCEPTED', 'b'), cancellationProgress: 'in_progress' as const };
    const result = splitProblemOrders([{ dateKey: 'undated', orders: [stopped, running] }]);
    expect(result.problems.map(({ id }) => id)).toEqual(['a']);
    expect(result.groups[0].orders.map(({ id }) => id)).toEqual(['b']);
  });

  it('배송 보류만 꺼내고 나머지 순서와 묶음은 그대로 둔다', () => {
    const groups: DateGroup[] = [
      { dateKey: 'overdue', orders: [order('ACCEPTED', 'a'), order('DELIVERY_HELD', 'b')] },
      { dateKey: '2026-10-02', orders: [order('DELIVERY_HELD', 'c')] },
      { dateKey: 'undated', orders: [order('PREPARING', 'd'), order('ACCEPTED', 'e')] },
    ];
    const result = splitProblemOrders(groups);
    expect(result.problems.map(({ id }) => id)).toEqual(['b', 'c']);
    expect(result.groups.map((group) => [group.dateKey, group.orders.map(({ id }) => id)])).toEqual(
      [
        ['overdue', ['a']],
        ['undated', ['d', 'e']],
      ],
    );
  });
});
