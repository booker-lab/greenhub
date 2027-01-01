import {
  type OrderStatus,
  type RoundPackingRow,
  readTagTexts,
  type TagText,
} from '@greenhub/shared';
import {
  type LabelLayout,
  type LabelSize,
  layoutPhraseLabel,
  layoutReceiverLabel,
} from './label-layout';

// 회차 라벨 인쇄 화면의 자료. 포장 목록에서 라벨에 필요한 칸만 골라 쓴다.
// 요청사항은 화분 겉에 붙는 라벨에 넣지 않는다. 전화번호는 포장 목록에 원래 없다.

export type LabelKind = 'receiver' | 'phrase';

/** 인쇄할 라벨 한 장. */
export interface RoundLabel {
  /** 고르기를 기억하는 열쇠. 자료를 다시 읽어도 같은 라벨이면 같다. */
  key: string;
  kind: LabelKind;
  /** 화면에서 어느 집 것인지 알아보는 글. 종이에는 찍지 않는다. */
  caption: string;
  address: string;
  recipient: string;
  productName: string;
  options: string;
  /** 이 화분에 달 문구 택의 글. 택이 없으면 빈 문자열 */
  tag: string;
  potText: string;
  orderTail: string;
  phrase: string;
}

export interface RoundLabels {
  labels: RoundLabel[];
  /** 취소가 진행 중이라 뺀 주문 수 */
  cancellingCount: number;
  /** 배송이 이미 끝나 뺀 주문 수 */
  deliveredCount: number;
}

export const RECEIVER_NOTICE = '받으시면 바로 안으로 들여 주세요';

const DELIVERED_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'DELIVERED',
  'PICKED_UP',
  'REVIEWED',
]);

export function buildPackingListPath(storeId: string, roundId: string): string {
  return `/stores/${encodeURIComponent(storeId)}/orders/packing-list?roundId=${encodeURIComponent(roundId)}`;
}

/** 주문번호 끝 네 자리. 주문번호가 없는 주문은 id 끝을 쓴다. */
export function orderTailOf(row: Pick<RoundPackingRow, 'orderId' | 'orderNumber'>): string {
  return `주문 ${(row.orderNumber ?? row.orderId).slice(-4).toUpperCase()}`;
}

/** 큰 줄과 작은 줄 사이의 가운뎃점은 택에 새길 수 없는 글자라, 고객이 적은 글과 섞이지 않는다. */
function tagLineOf({ main, sub }: TagText): string {
  return `택 문구: ${[main, sub].filter(Boolean).join(' · ')}`;
}

function labelsOfOrder(row: RoundPackingRow, kind: LabelKind): RoundLabel[] {
  const address = row.addressLabel ?? '주소 없음';
  const recipientName = row.recipientName ?? row.buyerName;
  const recipient = recipientName ? `${recipientName} 님` : '받는 분 이름 없음';
  const orderTail = orderTailOf(row);
  const shared = { kind, address, recipient, orderTail, phrase: row.packageLabel ?? '' };
  if (kind === 'phrase') {
    return [
      {
        ...shared,
        key: `phrase:${row.orderId}`,
        caption: `${address} · ${recipient} · ${orderTail}`,
        productName: '',
        options: '',
        tag: '',
        potText: '',
      },
    ];
  }
  const pots = row.items.flatMap((item) => {
    const tagTexts = readTagTexts(item.tagTexts);
    return Array.from({ length: Math.max(0, Math.floor(item.quantity) || 0) }, (_, potIndex) => ({
      item,
      tagText: tagTexts[potIndex],
    }));
  });
  return pots.map(({ item, tagText }, index) => {
    const potText = `${index + 1}/${pots.length}`;
    return {
      ...shared,
      key: `receiver:${row.orderId}:${index + 1}`,
      caption: `${address} · ${recipient} · ${potText}`,
      productName: item.productName,
      options: item.options.join(', '),
      tag: tagText ? tagLineOf(tagText) : '',
      potText,
    };
  });
}

/** 받는 집 라벨은 화분마다 한 장, 문구 라벨은 문구를 적은 주문마다 한 장이다. */
export function buildRoundLabels(rows: readonly RoundPackingRow[], kind: LabelKind): RoundLabels {
  const result: RoundLabels = { labels: [], cancellingCount: 0, deliveredCount: 0 };
  for (const row of rows) {
    if (kind === 'phrase' && !row.packageLabel) continue;
    // 배송 뒤 환불 중인 주문도 cancelling이라 배송이 끝났는지를 먼저 본다.
    if (DELIVERED_STATUSES.has(row.status)) result.deliveredCount += 1;
    else if (row.cancelling) result.cancellingCount += 1;
    else result.labels.push(...labelsOfOrder(row, kind));
  }
  return result;
}

/** 뺀 주문 안내. 뺀 주문이 없으면 null이다. */
export function excludedMessage({
  cancellingCount,
  deliveredCount,
}: Pick<RoundLabels, 'cancellingCount' | 'deliveredCount'>): string | null {
  const parts = [
    cancellingCount > 0 ? `취소 중인 주문 ${cancellingCount}건` : null,
    deliveredCount > 0 ? `배송이 끝난 주문 ${deliveredCount}건` : null,
  ].filter((part) => part !== null);
  return parts.length > 0 ? `${parts.join('과 ')}은 뺐어요.` : null;
}

export function layoutRoundLabel(
  label: RoundLabel,
  size: LabelSize,
  showNotice: boolean,
): LabelLayout {
  return label.kind === 'phrase'
    ? layoutPhraseLabel(label.phrase, size)
    : layoutReceiverLabel({ ...label, notice: showNotice ? RECEIVER_NOTICE : null }, size);
}

// 고르기: 처음에는 모두 인쇄한다. 뺀 라벨만 기억해, 자료를 다시 읽어 늘어난 라벨도 인쇄할 것으로 둔다.

export function toggleLabel(
  unselected: ReadonlySet<string>,
  key: string,
  selected: boolean,
): Set<string> {
  const next = new Set(unselected);
  if (selected) next.delete(key);
  else next.add(key);
  return next;
}

/** 지금 보이는 종류의 라벨을 모두 고르거나 모두 뺀다. 다른 종류에서 고른 것은 그대로다. */
export function setAllLabels(
  unselected: ReadonlySet<string>,
  labels: readonly RoundLabel[],
  selected: boolean,
): Set<string> {
  const next = new Set(unselected);
  for (const { key } of labels) {
    if (selected) next.delete(key);
    else next.add(key);
  }
  return next;
}

// 라벨 크기와 안내 한 줄은 이 기기에 기억한다.

export const LABEL_SIZE_PRESETS: readonly LabelSize[] = [
  { width: 100, height: 50 },
  { width: 100, height: 60 },
  { width: 80, height: 50 },
  { width: 60, height: 40 },
  { width: 50, height: 30 },
];
export const LABEL_WIDTH_RANGE = { min: 30, max: 110 } as const;
export const LABEL_HEIGHT_RANGE = { min: 20, max: 160 } as const;

export interface LabelSettings {
  size: LabelSize;
  notice: boolean;
}

export const DEFAULT_LABEL_SETTINGS: LabelSettings = { size: LABEL_SIZE_PRESETS[0], notice: true };
export const LABEL_SETTINGS_STORAGE_KEY = 'greenhub:label-print:v1';

/** 직접 적은 가로·세로. 소수 첫째 자리까지 받고, 범위를 벗어나면 null이다. */
export function parseLabelSize(width: string, height: string): LabelSize | null {
  const read = (value: string, { min, max }: { min: number; max: number }) => {
    if (!/^\d{1,3}(\.\d)?$/.test(value.trim())) return null;
    const number = Number(value);
    return number >= min && number <= max ? number : null;
  };
  const size = { width: read(width, LABEL_WIDTH_RANGE), height: read(height, LABEL_HEIGHT_RANGE) };
  return size.width !== null && size.height !== null
    ? { width: size.width, height: size.height }
    : null;
}

export function isPresetSize(size: LabelSize): boolean {
  return LABEL_SIZE_PRESETS.some(
    (preset) => preset.width === size.width && preset.height === size.height,
  );
}

type SettingsStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** 기억한 값을 읽는다. 없거나 망가졌으면 처음 값이다. */
export function readLabelSettings(storage: SettingsStorage): LabelSettings {
  try {
    const saved = JSON.parse(storage.getItem(LABEL_SETTINGS_STORAGE_KEY) ?? 'null');
    return {
      size:
        parseLabelSize(String(saved?.size?.width), String(saved?.size?.height)) ??
        DEFAULT_LABEL_SETTINGS.size,
      notice: typeof saved?.notice === 'boolean' ? saved.notice : DEFAULT_LABEL_SETTINGS.notice,
    };
  } catch {
    return DEFAULT_LABEL_SETTINGS;
  }
}

/** 저장하지 못해도(저장 공간 막힘 등) 인쇄는 할 수 있어야 하므로 조용히 넘어간다. */
export function writeLabelSettings(storage: SettingsStorage, settings: LabelSettings): void {
  try {
    storage.setItem(LABEL_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // 다음에 열 때 처음 값으로 보인다.
  }
}
