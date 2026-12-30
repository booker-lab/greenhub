/**
 * "오늘 배송표"의 순수 판단 모음 (DOM·IndexedDB·네트워크 없음, vitest로 검증).
 * 약속: docs/specs/mvp-sales-round-direct-delivery.md의 "오늘 배송표".
 *
 * 배송표는 그 시각에 읽은 배송 목록 하나를 통째로 베낀 종이다. 집마다 서버 소식을 맞추지 않는다. 사본에 있는 집은 사본이
 * 바뀌거나 지워질 때까지 늘 보이고, 이 휴대폰에서 한 일(사진·보류)만 시각과 함께 표시로 붙인다. 결과를 이 휴대폰이 직접
 * 본 집만 갈 집에서 내린다. 확실하지 않으면 갈 집에 두고 그렇게 적는다.
 */
import {
  type ListPreviewSource,
  toListPreviewOrder,
} from '../../app/board/_lib/list-preview-order';
import type { MapLinkOrder } from '../../app/map/_lib/map-navigation-link';
import { splitDeliveryAddress } from '../address-parts';
import type { DeliveryStop } from '../delivery-order';
import { orderItemLines, orderItemsLabel } from '../order-quantity';

/** 받아 둔 배송표를 두는 가장 긴 시간. 배송 사진 대기열(pending-photo-policy)과 같다. */
export const SHEET_MAX_AGE_MS = 12 * 60 * 60 * 1000;
/** 기기 시계가 이만큼 넘게 되돌아가면 받은 때를 믿을 수 없어 지운다. */
const SHEET_CLOCK_SKEW_MS = 5 * 60 * 1000;

export const SHEET_MEMO_MAX_LENGTH = 100;

/** 목록 응답에서 베낀 집 하나. 금액·결제·사진·로그인 정보는 넣지 않는다. */
export type ListedStop = {
  orderId: string;
  storeId: string;
  /** 회차 배송 시작 시각(ISO). */
  deliveryDate: string;
  /** 동·호수까지 붙은 주소. */
  address: string;
  /** 동·호수를 뺀 기본 주소(지도 검색용). */
  baseAddress: string | null;
  buyerName: string | null;
  /** "상품 · N개" 줄. */
  items: string[];
};

/** 목록 응답 하나에서 베낀 것. waitingIds는 그때 아직 시작하지 않았거나 보류한 회차 직배송 주문이다. */
export type SheetList = { stops: ListedStop[]; waitingIds: string[] };

export type SheetListOrder = ListPreviewSource & {
  id: string;
  address?: unknown;
  deliveryAddress?: { address?: unknown } | null;
  buyerName?: unknown;
  productName?: string | null;
  quantity?: number | null;
  items?: unknown;
};

/** 주문 상세로만 채우는 것. */
export type SheetContact = { buyerPhone: string | null; requestNote: string | null };
export type SheetPlace = Pick<ListedStop, 'address' | 'baseAddress'>;
export type SheetDetail = { contact: SheetContact; place: SheetPlace | null };

/** 이 휴대폰에서 한 일. seq는 한 때, settled는 성공을 직접 본 때의 저장소 번호다(보지 못했으면 null). */
export type SheetMark = { at: number; seq: number; settled: number | null };
export type SheetHoldMark = SheetMark & {
  /** 앞서 누른 보류. 이번 것이 거절되면 이것으로 되돌린다. 다시 눌렀으므로 결과는 모르는 것으로 둔다. */
  earlier: SheetHoldMark | null;
  /** 이 보류 뒤에 누른 배송 재개의 때. 거절된 것은 뺀다. */
  resumes: number[];
};
export type SheetMarks = { photo?: SheetMark; hold?: SheetHoldMark };

/** 화면이 읽는 집 하나. */
export type SheetStop = ListedStop & {
  /** 전화번호와 요청사항. 받지 못했거나 사진이 올라가 지웠으면 null. */
  contact: SheetContact | null;
  /** 기사가 적은 한 줄. 이 휴대폰에만 있다. */
  memo: string | null;
  marks: SheetMarks;
};

export type DeliverySheet = {
  userId: string;
  /** 이 목록을 서버에 요청한 때. */
  receivedAt: number;
  /** 그때 배송 중이 아니어서 넣지 않은 집 수. */
  waiting: number;
  /** 그 뒤에 읽은 목록이 이 사본과 달랐는데 아직 새로 베끼지 못했다. */
  outdated: boolean;
  stops: SheetStop[];
};

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** 배송 목록 응답 하나를 베낀다. 배송 중인 내 회차 직배송 집은 모두 넣는다. */
export function readSheetList(orders: readonly SheetListOrder[]): SheetList {
  const list: SheetList = { stops: [], waitingIds: [] };
  for (const order of orders) {
    const row = toListPreviewOrder(order);
    if (row) {
      list.stops.push({
        orderId: row.id,
        storeId: row.storeId as string,
        deliveryDate: row.deliveryDate as string,
        address: textOrNull(row.address) ?? '',
        baseAddress: textOrNull(row.deliveryAddress?.address),
        buyerName: textOrNull(row.buyerName),
        items: orderItemLines(row.items) ?? [orderItemsLabel(row.productName, row.quantity)],
      });
    } else if (
      (order.status === 'PREPARING' || order.status === 'DELIVERY_HELD') &&
      order.deliveryMethod === 'direct' &&
      typeof order.deliveryDate === 'string'
    ) {
      list.waitingIds.push(order.id);
    }
  }
  return list;
}

/** 주문 상세 응답에서 전화번호·요청사항·주소를 고른다. 내가 맡은 그 주문의 배송 중·보류 응답이 아니면 null. */
export function readSheetDetail(payload: unknown, orderId: string): SheetDetail | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const order = payload as Record<string, unknown>;
  if (order.id !== orderId || order.assignedToMe !== true) return null;
  if (order.status !== 'DELIVERING' && order.status !== 'DELIVERY_HELD') return null;
  const address = textOrNull(order.address);
  return {
    contact: {
      buyerPhone: textOrNull(order.buyerPhone),
      requestNote: textOrNull(order.requestNote),
    },
    place: address
      ? {
          address,
          baseAddress: textOrNull((order.deliveryAddress as { address?: unknown } | null)?.address),
        }
      : null,
  };
}

/**
 * 새로 읽은 목록이 사본과 같거나, 다른 까닭을 이 휴대폰의 표시로 설명할 수 있는가. 아니면 새로 베낀다.
 * seq는 그 목록을 요청하기 전에 받은 번호다(모르면 null).
 */
export function isSheetExplained(
  copy: SheetList,
  marksOf: (orderId: string) => SheetMarks,
  list: SheetList,
  seq: number | null,
): boolean {
  const listed = new Map(list.stops.map((stop) => [stop.orderId, stop]));
  const waiting = new Set(list.waitingIds);
  for (const stop of copy.stops) {
    const { photo, hold } = marksOf(stop.orderId);
    const now = listed.get(stop.orderId);
    if (now) {
      listed.delete(stop.orderId);
      // 결과까지 정해진 뒤에 읽은 목록이 배송 중이라고 하면 그 표시는 옛일이다.
      if (isSettledBefore(photo, seq) || isSettledBefore(hold, seq)) return false;
      if (JSON.stringify(now) !== JSON.stringify(stop)) return false;
    } else if (waiting.delete(stop.orderId) ? !isHeld({ hold }) : !isSheetStopFinished({ photo })) {
      // 성공을 본 보류는 보류된 것만, 올라간 사진은 목록에서 빠진 것만 설명한다.
      return false;
    }
  }
  return (
    listed.size === 0 &&
    waiting.size === copy.waitingIds.length &&
    copy.waitingIds.every((orderId) => waiting.has(orderId))
  );
}

export function isSettledBefore(mark: SheetMark | undefined, seq: number | null): boolean {
  return mark !== undefined && mark.settled !== null && (seq === null || mark.settled < seq);
}

/** 서버가 받아들인 것을 본 보류이고, 그 뒤에 재개를 누르지 않았다. */
const isHeld = ({ hold }: SheetMarks) =>
  hold !== undefined && hold.settled !== null && hold.resumes.length === 0;

/** 찍은 사진이 올라간 것을 본 집. 전화번호·요청사항·메모를 지운다. */
export function isSheetStopFinished(marks: SheetMarks | undefined): boolean {
  return marks?.photo !== undefined && marks.photo.settled !== null;
}

export function normalizeSheetMemo(value: string): string | null {
  return textOrNull(value.replace(/\s+/g, ' ').slice(0, SHEET_MEMO_MAX_LENGTH));
}

/** 두는 시간이 끝났는가. 받은 때가 한참 미래여도(시계를 되돌림) 끝난 것으로 본다. */
export function isSheetExpired(receivedAt: number, now: number): boolean {
  return now - receivedAt >= SHEET_MAX_AGE_MS || receivedAt - now > SHEET_CLOCK_SKEW_MS;
}

/**
 * 이 로그인으로 볼 수 있는 배송표. logins는 화면의 로그인과 서버가 확인한 로그인이고, 하나라도 다르면 보이지 않는다.
 * undefined는 신호가 없어 모르는 것, null은 로그인이 없는 것이다.
 */
export function sheetForLogins(
  sheet: DeliverySheet | null,
  logins: readonly (string | null | undefined)[],
): DeliverySheet | null {
  return sheet && logins.every((id) => id === undefined || id === sheet.userId) ? sheet : null;
}

/**
 * 받아 둔 집을 주문 모양으로 바꾼다. 배송 순서(delivery-order)·지도 링크·촬영 화면이 목록 주문과 같은 규칙으로 읽는다.
 * 보류 표시(deliveryHoldAt)는 넣지 않는다. 그래서 사진 대기열이 보내기 전에 서버에서 보류 여부를 확인한다.
 */
export function toSheetOrder(stop: ListedStop) {
  return {
    id: stop.orderId,
    status: 'DELIVERING' as const,
    deliveryMethod: 'direct' as const,
    assignedToMe: true,
    deliveryDate: stop.deliveryDate,
    storeId: stop.storeId,
    address: stop.address,
    deliveryAddress: stop.baseAddress ? { address: stop.baseAddress } : null,
    buyerName: stop.buyerName ?? undefined,
  } satisfies DeliveryStop & MapLinkOrder & Record<string, unknown>;
}

/** 이 탭의 사진 대기열에 있는 사진. */
export type QueuedPhoto = { orderId: string; state: string };

/**
 * 갈 집과 표시한 집으로 나눈다. 둘을 더하면 늘 사본의 모든 집이다. 표시한 집은 사진이 이 탭의 대기열에서 올라가기를
 * 기다리거나, 사진이 올라간 것이나 보류된 것을 이 휴대폰이 직접 본 집이다.
 */
export function groupSheet(sheet: DeliverySheet | null, queue: readonly QueuedPhoto[] = []) {
  const stops = sheet?.stops ?? [];
  const queued = new Set(queue.filter((e) => e.state !== 'failed').map((e) => e.orderId));
  const photographed = stops.filter(
    (stop) => queued.has(stop.orderId) || isSheetStopFinished(stop.marks),
  );
  const held = stops.filter((stop) => isHeld(stop.marks) && !photographed.includes(stop));
  return {
    toDeliver: stops.filter((stop) => !photographed.includes(stop) && !held.includes(stop)),
    photographed,
    held,
    /** 전화번호와 요청사항이 하나도 없는 집. */
    lacking: stops.filter((stop) => !stop.contact && !isSheetStopFinished(stop.marks)).length,
  };
}

/** 표시를 적는 말. 결과를 모르면 모른다고 쓴다. queued는 이 탭의 사진 대기열에 있는 그 사진의 상태와 찍은 때다. */
export function sheetMarkLines(
  { photo, hold }: SheetMarks,
  queued: { at: number; label: string } | null,
): string[] {
  const lines: string[] = [];
  if (queued) lines.push(`사진 찍음 ${formatSheetTime(queued.at)} · ${queued.label}`);
  else if (photo) {
    const at = formatSheetTime(photo.at);
    lines.push(
      photo.settled === null
        ? `${at}에 사진을 찍었지만 올라갔는지 확인하지 못했어요`
        : `사진 찍음 ${at}`,
    );
  }
  if (hold && hold.resumes.length > 0) lines.push('배송 재개를 눌렀지만 결과를 확인하지 못했어요');
  else if (hold) {
    const at = formatSheetTime(hold.at);
    lines.push(
      hold.settled === null
        ? `${at}에 보류를 눌렀지만 결과를 확인하지 못했어요`
        : `보류 누름 ${at}`,
    );
  }
  return lines;
}

/** 배송지 한 줄(동·호수가 있으면 동·호수). */
export function sheetAddressParts(stop: SheetPlace) {
  return splitDeliveryAddress(stop.address, stop.baseAddress) ?? { base: '-', detail: null };
}

const clock = new Intl.DateTimeFormat('ko-KR', {
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
  timeZone: 'Asia/Seoul',
});
/** "오전 7:05" */
export const formatSheetTime = (at: number): string => clock.format(at);
