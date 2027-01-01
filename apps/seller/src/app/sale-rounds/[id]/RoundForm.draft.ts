import type { SellerSaleRound } from '@/hooks/useSaleRounds';
import { toKstDateTimeInput } from './RoundForm.logic';
import type { FormDraft, ItemDraft, NumericValue } from './RoundForm.sections';

/** 회차 폼 임시저장(localStorage) 형식 버전. 형식을 바꾸면 올려서 옛 초안을 버린다. */
export const ROUND_DRAFT_VERSION = 1;
/** 입력이 멈춘 뒤 이만큼 지나면 임시저장한다. */
export const ROUND_DRAFT_SAVE_DELAY_MS = 500;
/** 이보다 오래된 초안은 일정·가격이 지났을 수 있어 복원하지 않고 버린다. */
export const ROUND_DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const KEY_PREFIX = 'seller_round_draft';

export interface StoredRoundDraft {
  version: typeof ROUND_DRAFT_VERSION;
  /** 초안을 저장한 시각(ISO). */
  savedAt: string;
  /** 초안을 만들 때 기준이 된 서버 회차 updatedAt(ISO). 새 회차는 null. */
  baseUpdatedAt: string | null;
  draft: FormDraft;
}

export type RoundDraftResolution =
  /** 저장된 초안이 없거나 읽을 수 없다 — 서버 값(기본값)으로 시작한다. */
  | { kind: 'none' }
  /** 오래돼 버렸다 — 안내 없이 서버 값으로 시작한다. */
  | { kind: 'expired' }
  /** 서버 회차가 초안보다 나중에 바뀌어 버렸다 — 버린 사실을 안내한다. */
  | { kind: 'stale' }
  /** 초안을 복원한다. */
  | { kind: 'restore'; draft: FormDraft };

/** 가게와 회차(새 회차는 'new')별로 나눈 임시저장 키. */
export function roundDraftStorageKey(storeId: string, roundId: string | null): string {
  return `${KEY_PREFIX}:${encodeURIComponent(storeId)}:${roundId === null ? 'new' : encodeURIComponent(roundId)}`;
}

// localStorage는 사생활 보호 모드·저장 공간 부족 등으로 던질 수 있어 모두 감싼다.
export function readStoredDraft(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStoredDraft(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {}
}

export function removeStoredDraft(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {}
}

/** 서버 회차(새 회차는 기본값)를 폼 입력 모양으로 바꾼다. 입력이 바뀌었는지 비교하는 기준이기도 하다. */
export function createRoundDraft(round: SellerSaleRound): FormDraft {
  return {
    name: round.name,
    orderOpenAt: toKstDateTimeInput(round.schedule.orderOpenAt),
    orderCloseAt: toKstDateTimeInput(round.schedule.orderCloseAt),
    auctionAt: toKstDateTimeInput(round.schedule.auctionAt),
    deliveryStartAt: toKstDateTimeInput(round.schedule.deliveryStartAt),
    deliveryEndAt: toKstDateTimeInput(round.schedule.deliveryEndAt),
    deliveryRegionEnabled: round.deliveryRegion.enabled,
    maxDeliveryAddresses: round.limits.maxDeliveryAddresses,
    maxItemQuantity: round.limits.maxItemQuantity,
    items: [...round.items]
      .sort((left, right) => left.displayOrder - right.displayOrder)
      .map((item, index) => ({
        key: `${item.id}:${index}`,
        productId: item.productId,
        name: item.productNameSnapshot,
        roundPrice: item.roundPrice,
        saleLimitQuantity: item.saleLimitQuantity,
        displayOrder: item.displayOrder,
        roundNote: item.roundNote ?? '',
      })),
  };
}

export function serializeRoundDraft(
  draft: FormDraft,
  savedAt: Date,
  baseUpdatedAt: string | null,
): string {
  const stored: StoredRoundDraft = {
    version: ROUND_DRAFT_VERSION,
    savedAt: savedAt.toISOString(),
    baseUpdatedAt,
    draft,
  };
  return JSON.stringify(stored);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumericValue(value: unknown): value is NumericValue {
  return (typeof value === 'number' && Number.isFinite(value)) || typeof value === 'string';
}

function isIsoTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function readItem(value: unknown): ItemDraft | null {
  if (!isRecord(value)) return null;
  const { key, productId, name, roundPrice, saleLimitQuantity, displayOrder, roundNote } = value;
  if (
    typeof key !== 'string' ||
    typeof productId !== 'string' ||
    typeof name !== 'string' ||
    !isNumericValue(roundPrice) ||
    !isNumericValue(saleLimitQuantity) ||
    !isNumericValue(displayOrder) ||
    (roundNote !== undefined && typeof roundNote !== 'string')
  ) {
    return null;
  }
  return {
    key,
    productId,
    name,
    roundPrice,
    saleLimitQuantity,
    displayOrder,
    roundNote: roundNote ?? '',
  };
}

function readFormDraft(value: unknown): FormDraft | null {
  if (!isRecord(value) || !Array.isArray(value.items)) return null;
  const stringKeys = [
    'name',
    'orderOpenAt',
    'orderCloseAt',
    'auctionAt',
    'deliveryStartAt',
    'deliveryEndAt',
  ] as const;
  if (stringKeys.some((key) => typeof value[key] !== 'string')) return null;
  if (
    typeof value.deliveryRegionEnabled !== 'boolean' ||
    !isNumericValue(value.maxDeliveryAddresses) ||
    !isNumericValue(value.maxItemQuantity)
  ) {
    return null;
  }
  const items: ItemDraft[] = [];
  for (const rawItem of value.items) {
    const item = readItem(rawItem);
    if (!item) return null;
    items.push(item);
  }
  // 노출 순서를 숫자로 적던 때 남은 초안도 적은 순서대로 놓는다. 비워 둔 상품은 뒤에 둔다.
  const order = (item: ItemDraft) =>
    item.displayOrder === '' ? Number.MAX_SAFE_INTEGER : Number(item.displayOrder);
  items.sort((left, right) => order(left) - order(right));
  return {
    name: value.name as string,
    orderOpenAt: value.orderOpenAt as string,
    orderCloseAt: value.orderCloseAt as string,
    auctionAt: value.auctionAt as string,
    deliveryStartAt: value.deliveryStartAt as string,
    deliveryEndAt: value.deliveryEndAt as string,
    deliveryRegionEnabled: value.deliveryRegionEnabled,
    maxDeliveryAddresses: value.maxDeliveryAddresses,
    maxItemQuantity: value.maxItemQuantity,
    items,
  };
}

/** 저장된 문자열을 읽는다. 형식이 하나라도 어긋나면 null(복원하지 않음)이다. */
export function parseRoundDraft(raw: string | null): StoredRoundDraft | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.version !== ROUND_DRAFT_VERSION) return null;
  if (!isIsoTimestamp(parsed.savedAt)) return null;
  if (parsed.baseUpdatedAt !== null && !isIsoTimestamp(parsed.baseUpdatedAt)) return null;
  const draft = readFormDraft(parsed.draft);
  if (!draft) return null;
  return {
    version: ROUND_DRAFT_VERSION,
    savedAt: parsed.savedAt,
    baseUpdatedAt: parsed.baseUpdatedAt,
    draft,
  };
}

/**
 * 저장된 초안을 복원할지 판정한다.
 * - 오래된 초안(만료)은 버린다.
 * - 수정 화면: 서버 회차 updatedAt이 초안의 기준 updatedAt과 다르면 서버 값을 우선한다.
 *   저장 시각(savedAt)은 기기 시계 값이라 서버 시각과 비교하지 않고 만료 판정에만 쓴다.
 */
export function resolveRoundDraft(input: {
  stored: StoredRoundDraft | null;
  /** 수정 화면의 서버 회차 updatedAt. 새 회차는 null. */
  roundUpdatedAt: string | null;
  now: Date;
}): RoundDraftResolution {
  const { stored, roundUpdatedAt, now } = input;
  if (!stored) return { kind: 'none' };
  const savedAt = Date.parse(stored.savedAt);
  if (now.getTime() - savedAt > ROUND_DRAFT_MAX_AGE_MS) return { kind: 'expired' };
  if (roundUpdatedAt !== null) {
    const serverUpdatedAt = Date.parse(roundUpdatedAt);
    if (!Number.isFinite(serverUpdatedAt) || stored.baseUpdatedAt !== roundUpdatedAt) {
      return { kind: 'stale' };
    }
  }
  return { kind: 'restore', draft: stored.draft };
}

// 키 순서와 상관없이 비교하려고 배열로 고정한다.
function normalizeForCompare(draft: FormDraft) {
  return [
    draft.name,
    draft.orderOpenAt,
    draft.orderCloseAt,
    draft.auctionAt,
    draft.deliveryStartAt,
    draft.deliveryEndAt,
    draft.deliveryRegionEnabled,
    String(draft.maxDeliveryAddresses),
    String(draft.maxItemQuantity),
    draft.items.map((item) => [
      item.key,
      item.productId,
      item.name,
      String(item.roundPrice),
      String(item.saleLimitQuantity),
      String(item.displayOrder),
      item.roundNote,
    ]),
  ];
}

/** 입력이 기준(서버 값·기본값)과 다른지 본다. 숫자 칸의 15와 '15'는 같은 값으로 본다. */
export function isRoundDraftDirty(draft: FormDraft, baseline: FormDraft): boolean {
  return (
    JSON.stringify(normalizeForCompare(draft)) !== JSON.stringify(normalizeForCompare(baseline))
  );
}

/**
 * 폼이 화면에 없을 때(상품을 불러오는 중·실패) 이 기기에 남은 임시저장으로 저장하지 않은 입력이 있는지 본다.
 * 폼이 열리면 복원할 초안이고 저장된 회차와 다를 때만 true다.
 */
export function hasStoredRoundEdits(
  round: SellerSaleRound,
  raw: string | null,
  now: Date,
): boolean {
  const resolution = resolveRoundDraft({
    stored: parseRoundDraft(raw),
    roundUpdatedAt: round.updatedAt,
    now,
  });
  return (
    resolution.kind === 'restore' && isRoundDraftDirty(resolution.draft, createRoundDraft(round))
  );
}
