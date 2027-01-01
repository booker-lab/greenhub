import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  claimRoundWork,
  clearRoundWork,
  isRoundWorkUnsaved,
  parseRoundWork,
  pruneRoundWork,
  readRoundWorkSnapshot,
  subscribeRoundWork,
  updateRoundWork,
} from './round-work';

const store = new Map<string, string>();
let blocked = false;

beforeEach(() => {
  store.clear();
  blocked = false;
  vi.stubGlobal('window', {
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage: {
      getItem: (key: string) => {
        if (blocked) throw new Error('막힘');
        return store.get(key) ?? null;
      },
      setItem: (key: string, value: string) => {
        if (blocked) throw new Error('막힘');
        store.set(key, value);
      },
      removeItem: (key: string) => {
        if (blocked) throw new Error('막힘');
        store.delete(key);
      },
    },
  });
  clearRoundWork();
});
afterEach(() => vi.unstubAllGlobals());

const work = (userId = 'seller-1') => parseRoundWork(readRoundWorkSnapshot(), userId);
const buy = (roundId: string, bought: Record<string, number>, userId = 'seller-1') =>
  updateRoundWork(userId, roundId, (current) => ({
    ...current,
    bought: { ...current.bought, ...bought },
  }));

describe('회차 메모(산 개수·포장 체크) 저장', () => {
  it('누구의 것인지 모르면 저장소에 쓰지 않고 그 화면에서만 쓴다', () => {
    buy('round-a', { 'product-1': 3 }, '');
    expect(store.size).toBe(0);
    expect(work('')['round-a']?.bought).toEqual({ 'product-1': 3 });
    expect(isRoundWorkUnsaved()).toBe(true);
    claimRoundWork('seller-1');
    expect(readRoundWorkSnapshot()).toBeNull();
  });

  it('회차마다 산 개수와 포장 체크를 따로 기억하고, 바뀌면 알린다', () => {
    const changed = vi.fn();
    const stop = subscribeRoundWork(changed);
    buy('round-a', { 'product-1': 3 });
    updateRoundWork('seller-1', 'round-a', (current) => ({ ...current, packed: ['order-1'] }));
    buy('round-b', { 'product-1': 1 });
    stop();
    expect(work()).toEqual({
      'round-a': { bought: { 'product-1': 3 }, packed: ['order-1'] },
      'round-b': { bought: { 'product-1': 1 }, packed: [] },
    });
    expect(changed).toHaveBeenCalledTimes(3);
  });

  it('ID·개수·체크 말고는 저장하지 않는다', () => {
    updateRoundWork('seller-1', 'round-a', () => ({
      bought: { 'product-1': 3, 'product-2': -1, 'product-3': 1.5 },
      packed: ['order-1', 'order-1'],
      buyerName: '김이천',
    }));
    expect(JSON.parse(readRoundWorkSnapshot() ?? '')).toEqual({
      userId: 'seller-1',
      rounds: { 'round-a': { bought: { 'product-1': 3 }, packed: ['order-1'] } },
    });
  });

  it('그 회차에 처음 적을 때만 true를 돌려준다(다른 기기에서 안 보인다는 안내를 한 번만)', () => {
    expect(buy('round-a', { 'product-1': 1 })).toBe(true);
    expect(buy('round-a', { 'product-1': 2 })).toBe(false);
  });

  it('다른 계정의 메모는 읽지 않고, 다른 계정으로 들어오면 지운다', () => {
    buy('round-a', { 'product-1': 3 });
    expect(work('seller-2')).toEqual({});
    claimRoundWork('seller-1');
    expect(work()).not.toEqual({});
    claimRoundWork('seller-2');
    expect(store.size).toBe(0);
  });

  it('끝났거나 목록에 없는 회차 것은 지우고, 회차 목록을 받지 못했으면 지우지 않는다', () => {
    buy('round-a', { 'product-1': 3 });
    buy('round-done', { 'product-1': 3 });
    buy('round-gone', { 'product-1': 3 });
    pruneRoundWork('seller-1', []);
    expect(Object.keys(work())).toHaveLength(3);
    pruneRoundWork('seller-1', [
      { id: 'round-a', status: 'CLOSED' },
      { id: 'round-done', status: 'COMPLETED' },
    ]);
    expect(Object.keys(work())).toEqual(['round-a']);
    pruneRoundWork('seller-1', [{ id: 'round-a', status: 'CANCELLED' }]);
    expect(store.size).toBe(0);
  });

  it('저장할 수 없는 브라우저에서도 켜 둔 동안은 기억하고, 저장되지 않았다고 알린다', () => {
    blocked = true;
    buy('round-a', { 'product-1': 3 });
    expect(work()['round-a'].bought).toEqual({ 'product-1': 3 });
    expect(isRoundWorkUnsaved()).toBe(true);
    clearRoundWork();
    expect(work()).toEqual({});
  });

  it('깨진 값은 없는 것으로 본다', () => {
    for (const raw of ['{', 'null', '[]', '{"userId":"seller-1","rounds":{"a":3}}']) {
      expect(parseRoundWork(raw, 'seller-1')).toEqual({});
    }
  });
});
