import { describe, expect, it } from 'vitest';
import { packingSortUrl, readPackingSort, sortPackingRows } from './packing-order';

const row = (address: string | null, detail: string | null = null) => ({
  address,
  addressLabel: detail ?? address,
});
const ROWS = [
  row('경기도 이천시 증신로 20', '101동 1203호'),
  row('경기 이천시 부발읍 경충대로 2091', '103동 302호'),
  row(null),
  row('경기도 이천시 증신로 3', '2층'),
  row('이천시 증신로 20', '101동 302호'),
  row('경기도 이천시 증신로20번길 5'),
  row('경기도 이천시 갈산로 12', '가동 5호'),
  row('경기도 이천시 증신로 20'),
  row('경기 이천시 증신로 20', '99동 1호'),
];

describe('포장 목록 순서', () => {
  it('주문번호순은 서버가 준 순서 그대로다', () => {
    expect(sortPackingRows(ROWS, 'number')).toEqual(ROWS);
  });

  it('주소순은 도로명·번지·동·호수를 숫자 크기로 견주고 주소가 없는 주문은 맨 뒤다', () => {
    expect(sortPackingRows(ROWS, 'address').map((each) => each.addressLabel)).toEqual([
      '가동 5호',
      '103동 302호',
      '2층',
      '경기도 이천시 증신로 20',
      '99동 1호',
      '101동 302호',
      '101동 1203호',
      '경기도 이천시 증신로20번길 5',
      null,
    ]);
  });

  it('기사 앱의 주소순과 같은 순서다', async () => {
    // 경로를 변수로 두어 이 앱의 타입 검사가 기사 앱 파일을 끌어오지 않게 한다.
    const driverModule = new URL('../../../driver/src/lib/delivery-order.ts', import.meta.url).href;
    const { arrangeDeliveries } = await import(/* @vite-ignore */ driverModule);
    const stops = ROWS.map(({ address, addressLabel }, index) => ({
      id: String(index),
      status: 'DELIVERING',
      deliveryMethod: 'direct',
      // 기사 응답의 address는 기본 주소에 상세 주소를 붙인 값이다.
      address: address && (addressLabel === address ? address : `${address} ${addressLabel}`),
      deliveryAddress: address ? { address } : null,
    }));
    const indexed = ROWS.map((each, index) => ({ ...each, id: String(index) }));
    expect(sortPackingRows(indexed, 'address').map(({ id }) => id)).toEqual(
      arrangeDeliveries(stops, null).map(({ id }: { id: string }) => id),
    );
  });

  it('고른 순서를 주소에 두고 다시 읽는다', () => {
    const url = packingSortUrl('/packing/round-1', 'address');
    expect(readPackingSort(new URL(url, 'https://seller.example.invalid').search)).toBe('address');
    expect(packingSortUrl('/packing/round-1', 'number')).toBe('/packing/round-1');
    expect(readPackingSort('')).toBe('number');
    expect(readPackingSort('?sort=other')).toBe('number');
  });
});
