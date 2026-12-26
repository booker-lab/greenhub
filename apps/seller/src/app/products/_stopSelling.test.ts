import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { findRoundsSelling, stopSellingNotice } from './_stopSelling';

const BASE = '/stores/store-1/sale-rounds';
const ROUNDS = [
  { id: 'draft', name: '작성 중 회차', status: 'DRAFT' },
  { id: 'next', name: '1월 26일 배송 회차', status: 'SCHEDULED' },
  { id: 'open', name: '1월 19일 배송 회차', status: 'OPEN' },
  { id: 'past', name: '지난 회차', status: 'CLOSED' },
];

function api(itemsByRound: Record<string, string[]>) {
  return vi.fn(async (path: string) => {
    if (path === BASE) return { items: ROUNDS };
    const id = path.slice(BASE.length + 1);
    return { items: (itemsByRound[id] ?? []).map((productId) => ({ productId })) };
  });
}

describe('판매 중지 전 회차 확인', () => {
  it('이 상품이 든 판매 예정·판매 중 회차만 찾는다', async () => {
    const get = api({ draft: ['p1'], next: ['p1', 'p2'], open: ['p2'], past: ['p1'] });
    await expect(findRoundsSelling(get, 'store-1', 'p1')).resolves.toEqual(['1월 26일 배송 회차']);
    expect(get.mock.calls.map(([path]) => path)).toEqual([BASE, `${BASE}/next`, `${BASE}/open`]);
  });

  it('회차를 하나라도 읽지 못하면 없다고 하지 않고 확인하지 못했다고 한다', async () => {
    const get = vi.fn(async (path: string) => {
      if (path === BASE) return { items: ROUNDS };
      throw new Error('연결 끊김');
    });
    await expect(findRoundsSelling(get, 'store-1', 'p1')).resolves.toBeNull();
    expect(stopSellingNotice(null)?.title).toBe('회차를 확인하지 못했어요');
  });

  it('회차에 든 상품이면 판매가 계속된다고 알리고, 아니면 묻지 않는다', () => {
    const notice = stopSellingNotice(['1월 26일 배송 회차']);
    expect(notice?.message).toContain('"1월 26일 배송 회차"에 들어 있어요.');
    expect(notice?.message).toContain('회차 판매는 계속되고 상품 화면만 안 보여요.');
    expect(stopSellingNotice([])).toBeNull();
  });
});

// 화면은 '@/' alias를 써서 직접 그리지 않고 배선만 고정한다.
describe('상품 목록의 판매 중지 배선', () => {
  const page = readFileSync(new URL('./page.tsx', import.meta.url), 'utf8');

  it('끌 때는 회차를 먼저 확인하고, 켤 때는 바로 바꾼다', () => {
    const toggle = page.slice(
      page.indexOf('async function handleToggleActive'),
      page.indexOf('async function changeActive'),
    );
    expect(toggle).toContain('if (product.isActive) {');
    expect(toggle.indexOf('findRoundsSelling(')).toBeLessThan(toggle.indexOf('changeActive('));
  });
});
