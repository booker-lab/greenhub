import { type RoundTagTextRow, toDateStrKST } from '@greenhub/shared';
import { buildCsv, roundCsvFileName } from './round-package-labels';

// 회차 문구 택 CSV. 화분 하나가 한 줄이다. 사람이 엑셀로 열고 택 출력 프로그램도 읽는다.
// 칸 순서와 이름, 앞에 붙는 작은따옴표를 빼는 약속은 명세(mvp-sales-round-direct-delivery.md "문구 택")가 정한다.

export const TAG_TEXT_CSV_HEADER = [
  '배송일',
  '주문번호',
  '상품',
  '화분',
  '화분 수',
  '큰 줄',
  '작은 줄',
];

/**
 * 수식 방지로 붙는 작은따옴표와 고객이 적은 것을 가리게, 원래 작은따옴표로 시작하는 칸에도 하나를 더 붙인다.
 * 읽는 쪽은 작은따옴표로 시작하면 맨 앞 하나만 빼면 언제나 원래 글이다.
 */
function markLeadingQuote(cell: string): string {
  return cell.startsWith("'") ? `'${cell}` : cell;
}

/** 배송일은 지난 회차 파일을 잘못 쓰지 않게 하려고 줄마다 넣는다(회차 배송 시작일, 서울 날짜). */
export function buildTagTextCsv(rows: RoundTagTextRow[], deliveryStartAt: string): string {
  const deliveryDate = toDateStrKST(new Date(deliveryStartAt));
  return buildCsv([
    TAG_TEXT_CSV_HEADER,
    ...rows.map((row) =>
      [
        deliveryDate,
        row.orderNumber ?? row.orderId,
        row.productName,
        String(row.potNumber),
        String(row.potCount),
        row.main,
        row.sub,
      ].map(markLeadingQuote),
    ),
  ]);
}

export function tagTextCsvFileName(roundName: string): string {
  return roundCsvFileName('택문구', roundName);
}

export function buildTagTextsPath(storeId: string, roundId: string): string {
  return `/stores/${encodeURIComponent(storeId)}/orders/tag-texts?roundId=${encodeURIComponent(roundId)}`;
}
