import { sellerOrderSearchMatcher } from './seller-order-search';

const matches = (query: string, address: string, addressDetail = '') =>
  sellerOrderSearchMatcher(query)?.({ deliveryAddress: { address, addressDetail } });

describe('판매자 주문 검색의 주소 비교', () => {
  it('띄어쓰기 수와 상관없이 짧은 시간에 끝난다', () => {
    const spaced = (words: string[], gap: number) => words.join(' '.repeat(gap));
    const words = ['경기도', '이천시', '부발읍', '경충대로', '아파트', '상가'];
    const repeated = Array.from({ length: 20 }, () => '가');
    const startedAt = performance.now();
    expect(matches(`${words.join(' ')} 끝`, spaced(words, 42))).toBe(false);
    expect(matches(words.join(' '), spaced(words, 42))).toBe(true);
    expect(matches(`${repeated.join(' ')} 끝`, spaced(repeated, 9))).toBe(false);
    expect(performance.now() - startedAt).toBeLessThan(200);
  });
});
