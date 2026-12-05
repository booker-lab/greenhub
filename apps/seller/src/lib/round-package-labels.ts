import type { RoundPackageLabelRow } from '@greenhub/shared';

// 회차 포장 라벨 CSV. 라벨 프린터 기종이 정해지기 전에 엑셀이나 라벨 프로그램으로 바로 읽을 수 있게 만든다.
// - 엑셀이 한글을 깨뜨리지 않도록 UTF-8 BOM을 붙이고 줄 끝은 CRLF로 쓴다.
// - 라벨 문구·이름은 손님이 직접 쓴 값이다. 엑셀이 수식으로 실행하지 않도록 =·+·-·@·탭·CR로 시작하는 칸은
//   앞에 작은따옴표를 붙인다(CSV 수식 주입 방지).

export const PACKAGE_LABEL_CSV_HEADER = ['주문번호', '주문자', '받는 분', '상품', '포장 라벨 문구'];

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function escapeCsvCell(value: string): string {
  const safe = FORMULA_PREFIX.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function formatPackageLabelItems(items: RoundPackageLabelRow['items']): string {
  return items
    .map((item) => {
      const options = item.options.length > 0 ? ` (${item.options.join(', ')})` : '';
      return `${item.productName} × ${item.quantity}${options}`;
    })
    .join(' / ');
}

export function buildPackageLabelCsv(rows: RoundPackageLabelRow[]): string {
  const lines = [
    PACKAGE_LABEL_CSV_HEADER,
    ...rows.map((row) => [
      row.orderNumber ?? row.orderId,
      row.buyerName ?? '',
      row.recipientName ?? '',
      formatPackageLabelItems(row.items),
      row.packageLabel,
    ]),
  ].map((cells) => cells.map(escapeCsvCell).join(','));
  return `﻿${lines.join('\r\n')}\r\n`;
}

/** 파일 이름에 쓸 수 없는 글자를 빼고 회차 이름을 붙인다(예: 포장라벨_12월 29일 배송 회차.csv). */
export function packageLabelCsvFileName(roundName: string): string {
  const safe = roundName
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .trim()
    .slice(0, 60);
  return `포장라벨_${safe || '회차'}.csv`;
}

export function buildPackageLabelsPath(storeId: string, roundId: string): string {
  return `/stores/${encodeURIComponent(storeId)}/orders/package-labels?roundId=${encodeURIComponent(roundId)}`;
}
