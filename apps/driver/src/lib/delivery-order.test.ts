import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  arrangeDeliveries,
  clearDeliveryOrder,
  type DeliveryStop,
  moveDelivery,
  parseDeliveryOrder,
  pruneDeliveryOrder,
  readDeliveryOrderSnapshot,
  saveDeliveryOrder,
} from './delivery-order';

const stop = (id: string, base: string, detail = '', status = 'DELIVERING'): DeliveryStop => ({
  id,
  status,
  deliveryMethod: 'direct',
  address: `${base} ${detail}`.trim(),
  deliveryAddress: { address: base },
});
const ids = (orders: readonly { id: string }[]) => orders.map((order) => order.id);

describe('주소순', () => {
  it('동·도로명끼리 모으고 번지와 동·호수는 숫자로 비교한다', () => {
    const orders = [
      stop('증포-403', '경기 이천시 증포동 403'),
      stop('중리-115', '경기 이천시 중리천로 115'),
      stop('갈산-1003', '경기 이천시 갈산로 78', '101동 1003호'),
      stop('중리-20', '경기 이천시 중리천로 20'),
      stop('갈산-203', '경기 이천시 갈산로 78', '101동 203호'),
      stop('증포-99', '경기 이천시 증포동 99-2'),
      stop('중리-20-3', '경기 이천시 중리천로 20-3'),
      stop('부발-1', '경기 이천시 부발읍 경충대로 1'),
    ];
    expect(ids(arrangeDeliveries(orders, null))).toEqual([
      '갈산-203',
      '갈산-1003',
      '부발-1',
      '중리-20',
      '중리-20-3',
      '중리-115',
      '증포-99',
      '증포-403',
    ]);
  });

  it('시·도를 줄여 쓴 주소와 풀어 쓴 주소를 한데 모은다', () => {
    const orders = [
      stop('b', '경기도 이천시 중리천로 30'),
      stop('c', '경기 이천시 중리천로 40'),
      stop('a', '이천시 중리천로 20'),
    ];
    expect(ids(arrangeDeliveries(orders, null))).toEqual(['a', 'b', 'c']);
  });

  it('거점은 거점 주소로 모으고, 주소를 모르는 주문은 끝, 보류는 응답 순서 그대로 뒤에 둔다', () => {
    const orders = [
      stop('held-2', '경기 이천시 갈산로 9', '', 'DELIVERY_HELD'),
      { id: 'unknown', status: 'DELIVERING' },
      stop('held-1', '경기 이천시 갈산로 1', '', 'DELIVERY_HELD'),
      stop('road', '경기 이천시 창전로 3'),
      { id: 'hub', status: 'DELIVERING', deliveryMethod: 'hub', hubAddress: '경기 이천시 갈산로 5' },
    ];
    expect(ids(arrangeDeliveries(orders, null))).toEqual([
      'hub',
      'road',
      'unknown',
      'held-2',
      'held-1',
    ]);
  });
});

describe('정한 순서', () => {
  const orders = ['1', '2', '3', '4'].map((n) => stop(n, `경기 이천시 중리천로 ${n}`));

  it('정한 순서를 앞에 두고, 새로 들어온 주문은 주소가 앞이어도 끝에 붙인다', () => {
    expect(ids(arrangeDeliveries(orders, ['4', '2']))).toEqual(['4', '2', '1', '3']);
  });

  it('위로·아래로·맨 위로 옮기고, 끝에서는 그대로 둔다', () => {
    const list = ['a', 'b', 'c'];
    expect(moveDelivery(list, 'c', 'up')).toEqual(['a', 'c', 'b']);
    expect(moveDelivery(list, 'a', 'down')).toEqual(['b', 'a', 'c']);
    expect(moveDelivery(list, 'c', 'first')).toEqual(['c', 'a', 'b']);
    expect(moveDelivery(list, 'a', 'up')).toEqual(list);
    expect(moveDelivery(list, 'a', 'first')).toEqual(list);
    expect(moveDelivery(list, 'c', 'down')).toEqual(list);
    expect(moveDelivery(list, 'none', 'up')).toEqual(list);
  });

  it('완료·보류로 빠진 주문만 지운다. 새 주문은 더하지 않는다', () => {
    expect(pruneDeliveryOrder(['4', '2', '9'], ['2', '3', '4'])).toEqual(['4', '2']);
    expect(pruneDeliveryOrder(['4'], [])).toEqual([]);
  });
});

describe('휴대폰 저장', () => {
  let values: Map<string, string>;
  const storage = (blocked = false) => ({
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (blocked) throw new Error('QuotaExceededError');
      values.set(key, value);
    },
    removeItem: (key: string) => void values.delete(key),
  });

  beforeEach(() => {
    values = new Map();
  });
  afterEach(() => {
    vi.stubGlobal('window', { localStorage: storage() });
    clearDeliveryOrder();
    vi.unstubAllGlobals();
  });

  it('주문 ID와 순서, 누구의 순서인지만 저장한다', () => {
    vi.stubGlobal('window', { localStorage: storage() });
    expect(saveDeliveryOrder('driver-1', ['b', 'a'])).toBe(true);
    expect([...values.values()].map((value) => JSON.parse(value))).toEqual([
      { userId: 'driver-1', orderIds: ['b', 'a'] },
    ]);
    expect(parseDeliveryOrder(readDeliveryOrderSnapshot(), 'driver-1')).toEqual(['b', 'a']);
  });

  it('다른 계정의 순서와 깨진 값은 쓰지 않는다', () => {
    vi.stubGlobal('window', { localStorage: storage() });
    saveDeliveryOrder('driver-1', ['b', 'a']);
    expect(parseDeliveryOrder(readDeliveryOrderSnapshot(), 'driver-2')).toBeNull();
    for (const raw of [null, '', '{', '[]', '{"userId":"driver-1"}']) {
      expect(parseDeliveryOrder(raw, 'driver-1')).toBeNull();
    }
    expect(parseDeliveryOrder('{"userId":"d","orderIds":["a",3,"","a","b"]}', 'd')).toEqual([
      'a',
      'b',
    ]);
  });

  it('지우면 남지 않는다', () => {
    vi.stubGlobal('window', { localStorage: storage() });
    saveDeliveryOrder('driver-1', ['a']);
    clearDeliveryOrder();
    expect(values.size).toBe(0);
    expect(readDeliveryOrderSnapshot()).toBeNull();
  });

  it('쓰기가 막혀도 앱을 켜 둔 동안은 새 순서를 쓰고, 옛 값으로 돌아가지 않는다', () => {
    vi.stubGlobal('window', { localStorage: storage() });
    saveDeliveryOrder('driver-1', ['old']);
    vi.stubGlobal('window', { localStorage: storage(true) });
    expect(saveDeliveryOrder('driver-1', ['b', 'a'])).toBe(false);
    expect(parseDeliveryOrder(readDeliveryOrderSnapshot(), 'driver-1')).toEqual(['b', 'a']);
  });

  it('저장소 접근 자체가 막혀도 던지지 않는다', () => {
    vi.stubGlobal('window', {
      get localStorage(): Storage {
        throw new Error('SecurityError');
      },
    });
    expect(saveDeliveryOrder('driver-1', ['b', 'a'])).toBe(false);
    expect(parseDeliveryOrder(readDeliveryOrderSnapshot(), 'driver-1')).toEqual(['b', 'a']);
    clearDeliveryOrder();
    expect(readDeliveryOrderSnapshot()).toBeNull();
  });
});
