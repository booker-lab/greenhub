import type { RoundTagTextRow } from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import { buildTagTextCsv, buildTagTextsPath, tagTextCsvFileName } from './round-tag-texts';

const row = (overrides: Partial<RoundTagTextRow> = {}): RoundTagTextRow => ({
  orderId: 'order-1',
  orderNumber: '20270117-000001',
  productName: '빅립',
  potNumber: 1,
  potCount: 2,
  main: '축하합니다',
  sub: '엄마 딸 지은',
  ...overrides,
});
// 서울 1월 26일 07:00. UTC로는 25일이다.
const DELIVERY_START_AT = '2027-01-25T22:00:00.000Z';

describe('회차 문구 택 CSV', () => {
  it('화분마다 한 줄을 쓰고, 배송일은 서울 날짜로 넣는다', () => {
    const csv = buildTagTextCsv(
      [row(), row({ potNumber: 2, main: '사랑해요', sub: '' }), row({ orderNumber: null })],
      DELIVERY_START_AT,
    );

    expect(csv.startsWith('\ufeff')).toBe(true);
    expect(csv.slice(1).split('\r\n')).toEqual([
      '배송일,주문번호,상품,화분,화분 수,큰 줄,작은 줄',
      '2027-01-26,20270117-000001,빅립,1,2,축하합니다,엄마 딸 지은',
      '2027-01-26,20270117-000001,빅립,2,2,사랑해요,',
      '2027-01-26,order-1,빅립,1,2,축하합니다,엄마 딸 지은',
      '',
    ]);
  });

  it('수식으로 읽힐 글은 작은따옴표를 붙이고, 쉼표와 따옴표는 감싼다', () => {
    const csv = buildTagTextCsv([row({ main: '=1+1', sub: '"사랑", 엄마' })], DELIVERY_START_AT);
    expect(csv.split('\r\n')[1]).toBe(
      '2027-01-26,20270117-000001,빅립,1,2,\'=1+1,"""사랑"", 엄마"',
    );
  });

  it('맨 앞 작은따옴표 하나만 빼면 언제나 원래 글이다', () => {
    const texts = ['+1', "'+1", "''+1", "'사랑해", "'", '사랑해', "엄마's", '=1', '-1', '@엄마'];
    const csv = buildTagTextCsv(
      texts.map((main) => row({ main, sub: main })),
      DELIVERY_START_AT,
    );
    const cells = csv.split('\r\n').slice(1, -1).map((line) => line.split(',').slice(5));
    expect(cells.map((pair) => pair.map((cell) => cell.replace(/^'/, '')))).toEqual(
      texts.map((text) => [text, text]),
    );
    expect(new Set(cells.map(([main]) => main)).size).toBe(texts.length);
    expect(cells.some(([main]) => /^[=+\-@]/.test(main))).toBe(false);
  });

  it('파일 이름에 회차 이름을 붙이고 조회 주소를 인코딩한다', () => {
    expect(tagTextCsvFileName('1월 26일 배송/회차')).toBe('택문구_1월 26일 배송회차.csv');
    expect(buildTagTextsPath('store 1', 'round/1')).toBe(
      '/stores/store%201/orders/tag-texts?roundId=round%2F1',
    );
  });
});
