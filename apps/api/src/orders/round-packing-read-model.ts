import {
  type OrderStatus,
  type RoundPackageLabelRow,
  type RoundPackingRow,
  type RoundTagTextRow,
  readTagTexts,
} from '@greenhub/shared';
import { textField } from '../common/text-field';
import { isOrderCancellationInProgress } from './order-cancellation-state';

type OrderRecord = Record<string, any>;

export interface RoundOrderDocument {
  id: string;
  order: OrderRecord;
}

// 포장하지 않는 상태: 결제 전, 취소, 미배송 종결. 포장 라벨·문구 택 목록·포장 목록이 같이 쓴다.
const PACKING_EXCLUDED_STATUSES = new Set(['PENDING', 'CANCELLED', 'CLOSED_UNDELIVERED']);

/** 회차 주문에서 포장하지 않는 상태를 빼고 주문번호(없으면 id) 오름차순으로 늘어놓는다. */
export function selectPackableRoundOrders(orders: RoundOrderDocument[]): RoundOrderDocument[] {
  const sortKey = ({ id, order }: RoundOrderDocument) => orderNumberOf(order) ?? id;
  return orders
    .filter(({ order }) => !PACKING_EXCLUDED_STATUSES.has(order['status']))
    .sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
}

/** 포장 라벨 한 행. 라벨 문구가 없거나 취소가 진행 중인 주문은 라벨을 뽑지 않으므로 null이다. */
export function projectRoundPackageLabel({
  id,
  order,
}: RoundOrderDocument): RoundPackageLabelRow | null {
  if (isOrderCancellationInProgress(order)) return null;
  const packageLabel = nonEmptyText(order['packageLabel']);
  if (!packageLabel) return null;
  return {
    orderId: id,
    orderNumber: orderNumberOf(order),
    buyerName: typeof order['buyerName'] === 'string' ? order['buyerName'] : null,
    recipientName:
      typeof order['gift']?.['recipientName'] === 'string' ? order['gift']['recipientName'] : null,
    packageLabel,
    items: orderItemsOf(order).map(projectPackedItem),
  };
}

/**
 * 문구 택 목록. 택은 화분마다 하나라 화분 하나가 한 행이고, 주문 안의 상품 순서와 화분 순서를 지킨다.
 * 화분 번호는 택이 없는 화분까지 센다. 포장 목록으로 찍는 받는 집 라벨의 번호(2/3)와 같아야 택과 라벨을 맞춰 볼 수 있다.
 * 취소가 진행 중인 주문은 택을 뽑지 않으므로 뺀다. 출력에 필요한 칸만 싣는다(이름·주소·전화 없음).
 */
export function projectRoundTagTexts({ id, order }: RoundOrderDocument): RoundTagTextRow[] {
  if (isOrderCancellationInProgress(order)) return [];
  const pots = orderItemsOf(order).flatMap((item) => {
    const tagTexts = readTagTexts(item['tagTexts']);
    return Array.from({ length: Number(item['quantity'] ?? 0) }, (_, index) => ({
      productName: String(item['productName'] ?? ''),
      tagText: tagTexts[index],
    }));
  });
  return pots.flatMap(({ productName, tagText }, index) =>
    tagText
      ? [
          {
            orderId: id,
            orderNumber: orderNumberOf(order),
            productName,
            potNumber: index + 1,
            potCount: pots.length,
            main: tagText.main,
            sub: tagText.sub,
          },
        ]
      : [],
  );
}

/**
 * 포장 목록 한 행. 판매자가 주문 상세에서 이미 보는 값만 고른다.
 * 전화번호·사용자 id·결제 식별자는 싣지 않는다(주문 문서를 펼치지 말고 칸을 하나씩 적는다).
 */
export function projectRoundPackingRow({ id, order }: RoundOrderDocument): RoundPackingRow {
  // 선물도 배송지는 주문의 deliveryAddress 하나다. gift에는 받는 분 이름·연락처만 있고 주소가 없다.
  const deliveryAddress = order['deliveryAddress'];
  return {
    orderId: id,
    orderNumber: orderNumberOf(order),
    status: order['status'] as OrderStatus,
    cancelling: isOrderCancellationInProgress(order),
    createdAt: isoDateTimeOrNull(order['createdAt']),
    buyerName: nonEmptyText(order['buyerName']),
    recipientName: nonEmptyText(order['gift']?.['recipientName']),
    addressLabel:
      nonEmptyText(deliveryAddress?.['addressDetail']) ??
      nonEmptyText(deliveryAddress?.['address']),
    address: nonEmptyText(deliveryAddress?.['address']),
    packageLabel: nonEmptyText(order['packageLabel']),
    requestNote: nonEmptyText(order['requestNote']),
    items: orderItemsOf(order).map((item) => {
      const tagTexts = readTagTexts(item['tagTexts']);
      return {
        roundItemId: nonEmptyText(item['roundItemId']),
        productId: nonEmptyText(item['productId']),
        ...projectPackedItem(item),
        ...(tagTexts.length > 0 ? { tagTexts } : {}),
      };
    }),
  };
}

function projectPackedItem(item: OrderRecord) {
  return {
    productName: String(item['productName'] ?? ''),
    quantity: Number(item['quantity'] ?? 0),
    options: Array.isArray(item['selectedOptions'])
      ? item['selectedOptions']
          .filter((option: OrderRecord) => option && option['choiceLabel'])
          .map((option: OrderRecord) =>
            option['groupName']
              ? `${textField(option['groupName'])}: ${textField(option['choiceLabel'])}`
              : textField(option['choiceLabel']),
          )
      : [],
  };
}

function orderItemsOf(order: OrderRecord): OrderRecord[] {
  return Array.isArray(order['orderItems']) ? order['orderItems'] : [];
}

function orderNumberOf(order: OrderRecord): string | null {
  return typeof order['orderNumber'] === 'string' ? order['orderNumber'] : null;
}

function nonEmptyText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return value.trim() || null;
}

/** Firestore Timestamp·Date·날짜 문자열을 ISO 문자열로 맞춘다. 읽을 수 없는 값은 null이다. */
function isoDateTimeOrNull(value: unknown): string | null {
  const source =
    typeof (value as { toDate?: unknown } | null)?.toDate === 'function'
      ? (value as { toDate(): unknown }).toDate()
      : value;
  if (typeof source !== 'string' && !(source instanceof Date)) return null;
  const date = new Date(source);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
