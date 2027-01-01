import { sellerOrderSearchMatcher } from './seller-order-search';

const matches = (query: string, address: string, addressDetail = '') =>
  sellerOrderSearchMatcher(query)?.({ deliveryAddress: { address, addressDetail } });

describe('판매자 주문 검색의 주소 비교', () => {
  const ROAD = '경기도 이천시 증신로 20';

  it.each([
    ['101-302', '101동 302호'],
    ['101 302', '101동 302호'],
    ['101동 302호', '101동 302호'],
    ['101동 302호', '101-302'],
    ['101-302', '101 302'],
    ['302호', '101 302'],
    ['302호', '302'],
    ['증신로 20, 101동 302호', '101동 302호'],
    ['증신로 20 101-302', '101동 302호'],
    ['증신로 20 101동', '101동, 302호'],
    ['경기 이천시 증신로 20', '101동 302호'],
    ['경기도 이천시', '101동 302호'],
  ])('"%s"로 상세 주소 "%s"를 찾는다', (query, detail) => {
    expect(matches(query, ROAD, detail)).toBe(true);
  });

  it.each([
    ['302호', '101동 1302호'],
    ['302호', '302동 101호'],
    ['302호', '302동 상가'],
    ['101-302', '101동 3021호'],
    ['101-302', '1101동 302호'],
    ['101 302', '302동 101호'],
    ['302호', '3층'],
    ['20101', '101동 302호'],
    ['충북 청주시', '101동 302호'],
    [',,', '101동 302호'],
    [', 3', '101동 302호'],
  ])('"%s"로 상세 주소 "%s"를 찾지 않는다', (query, detail) => {
    expect(matches(query, ROAD, detail)).toBe(false);
  });

  it('줄여 쓴 시·도 이름을 주소에 적은 주문도 찾는다', () => {
    expect(matches('경기도 이천시 증신로', '경기 이천시 증신로 20')).toBe(true);
  });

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
