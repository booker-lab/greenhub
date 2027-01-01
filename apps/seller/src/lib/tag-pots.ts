import { readTagTexts, type TagText } from '@greenhub/shared';

/** 화분 하나에 달 문구 택. */
export interface TagPot extends TagText {
  /** 이 주문의 화분 가운데 몇 번째인지(예: "화분 2/3"). */
  pot: string;
}

/**
 * 문구 택이 있는 상품과 그 화분들. 화분 번호는 받는 집 라벨·택 문구 CSV와 같게, 택이 없는 화분까지
 * 주문 전체에서 센다.
 */
export function tagPotsByItem<Item extends { quantity: number; tagTexts?: unknown }>(
  items: readonly Item[],
): Array<{ item: Item; pots: TagPot[] }> {
  const potCount = items.reduce((sum, { quantity }) => sum + quantity, 0);
  let potsBefore = 0;
  const found: Array<{ item: Item; pots: TagPot[] }> = [];
  for (const item of items) {
    const before = potsBefore;
    const pots = readTagTexts(item.tagTexts).map((text, index) => ({
      ...text,
      pot: `화분 ${before + index + 1}/${potCount}`,
    }));
    if (pots.length > 0) found.push({ item, pots });
    potsBefore += item.quantity;
  }
  return found;
}
