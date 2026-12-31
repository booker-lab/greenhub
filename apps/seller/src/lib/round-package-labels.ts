import type { RoundPackageLabelRow } from '@greenhub/shared';

// 회차 포장 라벨 CSV. 라벨 프린터 기종이 정해지기 전에 엑셀이나 라벨 프로그램으로 바로 읽을 수 있게 만든다.
// - 엑셀이 한글을 깨뜨리지 않도록 UTF-8 BOM을 붙이고 줄 끝은 CRLF로 쓴다.
// - 라벨 문구·이름은 손님이 직접 쓴 값이다. 엑셀이 수식으로 실행하지 않도록 =·+·-·@·탭·CR로 시작하는 칸은
//   앞에 작은따옴표를 붙인다(CSV 수식 주입 방지).

export const PACKAGE_LABEL_CSV_HEADER = ['주문번호', '주문자', '받는 분', '상품', '포장 라벨 문구'];

// 엑셀이 수식으로 읽는 첫 글자(=, +, -, @, 탭, CR).
const FORMULA_FIRST_CHARS = new Set(['=', '+', '-', '@', '\t', '\r']);

export function escapeCsvCell(value: string): string {
  const safe = FORMULA_FIRST_CHARS.has(value.charAt(0)) ? `'${value}` : value;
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

/** 칸을 모두 escapeCsvCell로 막고 BOM과 CRLF를 붙인 CSV. 문구 택 목록(round-tag-texts.ts)도 쓴다. */
export function buildCsv(lines: string[][]): string {
  const text = lines.map((cells) => cells.map(escapeCsvCell).join(','));
  return `﻿${text.join('\r\n')}\r\n`;
}

export function buildPackageLabelCsv(rows: RoundPackageLabelRow[]): string {
  return buildCsv([
    PACKAGE_LABEL_CSV_HEADER,
    ...rows.map((row) => [
      row.orderNumber ?? row.orderId,
      row.buyerName ?? '',
      row.recipientName ?? '',
      formatPackageLabelItems(row.items),
      row.packageLabel,
    ]),
  ]);
}

// Windows 파일 이름에 쓸 수 없는 글자. 제어 문자(코드 0x20 미만)도 뺀다.
const FILE_NAME_FORBIDDEN = new Set(['\\', '/', ':', '*', '?', '"', '<', '>', '|']);

/** 파일 이름에 쓸 수 없는 글자를 빼고 회차 이름을 붙인다(예: 포장라벨_12월 29일 배송 회차.csv). */
export function roundCsvFileName(kind: string, roundName: string): string {
  const safe = Array.from(roundName)
    .filter((char) => char.charCodeAt(0) >= 0x20 && !FILE_NAME_FORBIDDEN.has(char))
    .join('')
    .trim()
    .slice(0, 60);
  return `${kind}_${safe || '회차'}.csv`;
}

export function packageLabelCsvFileName(roundName: string): string {
  return roundCsvFileName('포장라벨', roundName);
}

export function buildPackageLabelsPath(storeId: string, roundId: string): string {
  return `/stores/${encodeURIComponent(storeId)}/orders/package-labels?roundId=${encodeURIComponent(roundId)}`;
}
