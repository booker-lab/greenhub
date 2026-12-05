import type { RoundPackageLabelRow } from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import {
  buildPackageLabelCsv,
  buildPackageLabelsPath,
  escapeCsvCell,
  packageLabelCsvFileName,
} from './round-package-labels';

const row = (overrides: Partial<RoundPackageLabelRow> = {}): RoundPackageLabelRow => ({
  orderId: 'order-1',
  orderNumber: '20261220-000001',
  buyerName: '김손님',
  recipientName: null,
  packageLabel: '(주)그린 대표 홍길동',
  items: [{ productName: '빅립', quantity: 1, options: ['화분: 백자'] }],
  ...overrides,
});

describe('회차 포장 라벨 CSV', () => {
  it('BOM·머리줄·CRLF로 주문마다 한 줄을 쓴다', () => {
    const csv = buildPackageLabelCsv([
      row(),
      row({
        orderId: 'order-2',
        orderNumber: null,
        recipientName: '성춘향',
        packageLabel: '이몽룡',
        items: [
          { productName: '만천홍', quantity: 2, options: [] },
          { productName: '빅립', quantity: 1, options: ['화분: 백자', '리본'] },
        ],
      }),
    ]);

    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv.slice(1).split('\r\n')).toEqual([
      '주문번호,주문자,받는 분,상품,포장 라벨 문구',
      '20261220-000001,김손님,,빅립 × 1 (화분: 백자),(주)그린 대표 홍길동',
      'order-2,김손님,성춘향,"만천홍 × 2 / 빅립 × 1 (화분: 백자, 리본)",이몽룡',
      '',
    ]);
  });

  it('쉼표·따옴표·줄바꿈은 따옴표로 감싼다', () => {
    expect(escapeCsvCell('홍길동, 김철수')).toBe('"홍길동, 김철수"');
    expect(escapeCsvCell('"축" 개업')).toBe('"""축"" 개업"');
    expect(escapeCsvCell('첫줄\n둘째줄')).toBe('"첫줄\n둘째줄"');
  });

  it.each(['=HYPERLINK("http://x")', '+1+1', '-2+3', '@SUM(A1)', '\t탭'])(
    '수식으로 읽힐 수 있는 %p는 작은따옴표를 붙여 글자로 둔다',
    (value) => {
      expect(escapeCsvCell(value).replace(/^"/, '').startsWith("'")).toBe(true);
    },
  );

  it('파일 이름에서 쓸 수 없는 글자를 뺀다', () => {
    expect(packageLabelCsvFileName('12월 29일 배송 회차')).toBe('포장라벨_12월 29일 배송 회차.csv');
    expect(packageLabelCsvFileName('a/b:c*?"<>|')).toBe('포장라벨_abc.csv');
    expect(packageLabelCsvFileName('  ')).toBe('포장라벨_회차.csv');
  });

  it('조회 주소의 가게·회차 id를 인코딩한다', () => {
    expect(buildPackageLabelsPath('store 1', 'round/1')).toBe(
      '/stores/store%201/orders/package-labels?roundId=round%2F1',
    );
  });
});
