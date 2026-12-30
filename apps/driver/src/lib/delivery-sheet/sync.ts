/** 배송 목록을 새로 읽을 때마다 부른다. 필요하면 통째로 새로 베끼고, 전화번호와 요청사항을 주문 상세로 채운다. */
import { readSheetDetail, readSheetList, type SheetListOrder } from './policy';
import type { DeliverySheetStore, SheetTicket } from './store';

/** 한꺼번에 읽는 집 수. 새벽의 약한 신호에서 요청끼리 자리를 다투지 않게 적게 둔다. */
const PARALLEL = 3;
/** 상세를 받지 못한 집을 다시 읽기 전에 쉬는 시간. 다 써도 못 받으면 못 받았다고 보인다. */
const RETRY_AFTER_MS = [2_000, 5_000];

/** 서버가 알려 준 지금 로그인. 기사 ID, 로그인 없음(null), 확인하지 못함(undefined). */
export type ServerUserRead = () => Promise<string | null | undefined>;

/** 서버에 지금 로그인을 묻고 저장소에 적는다(다르면 저장소가 지운다). 확인하지 못했으면 그대로 둔다. */
export async function confirmLogin(
  store: DeliverySheetStore,
  readServerUserId: ServerUserRead,
): Promise<string | null | undefined> {
  const { seq } = await store.begin();
  const userId = await readServerUserId();
  if (userId !== undefined) await store.confirmLogin(userId, seq);
  return userId;
}

/** 새로 베껴야 하는데 베끼지 못했으면 false. */
export async function receiveSheetList(args: {
  store: DeliverySheetStore;
  userId: string;
  /** 목록을 요청하기 전에 받은 번호. 받지 못했으면 견주기만 한다. */
  ticket: SheetTicket | null;
  /** 배송 목록 응답 하나 전부. */
  orders: readonly SheetListOrder[];
  /** "다시 받기"를 눌렀으면 사본과 같아도 새로 베낀다. */
  force: boolean;
  /** 이 기사의 로그인일 때만 베낀다. */
  readServerUserId: ServerUserRead;
  /** 주문 상세 200 응답의 본문. 받지 못했으면 null. */
  readDetail: (orderId: string) => Promise<unknown>;
  wait: (ms: number) => Promise<void>;
  /** 더 새 목록을 받기 시작했으면 false. */
  isCurrent: () => boolean;
  onChanged: () => void;
}): Promise<boolean> {
  const { store, userId, ticket, isCurrent, onChanged } = args;
  const list = readSheetList(args.orders);
  const changed = await store.isChanged(userId, ticket, list);
  // 같아졌을 때도 알린다. "바뀐 것이 있어요"가 화면에 남지 않게 한다.
  onChanged();
  if (changed || args.force) {
    if (!ticket) return false;
    const login = await confirmLogin(store, args.readServerUserId);
    if (login !== userId) {
      onChanged();
      return false;
    }
    await store.save(userId, ticket, list);
    onChanged();
  }
  for (const pause of [0, ...RETRY_AFTER_MS]) {
    const lacking = await store.lacking(userId);
    if (!lacking || lacking.orderIds.length === 0) break;
    if (pause > 0) await args.wait(pause);
    const { seq, orderIds } = lacking;
    const work = async () => {
      for (let id = orderIds.shift(); id && isCurrent(); id = orderIds.shift()) {
        const detail = readSheetDetail(await args.readDetail(id), id);
        if (detail && (await store.fill(seq, id, detail))) onChanged();
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, work));
    if (!isCurrent()) break;
  }
  return true;
}
