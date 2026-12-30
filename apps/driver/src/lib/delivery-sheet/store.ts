/**
 * 배송표 저장소. 이 휴대폰에 사본은 하나이고, 기록 하나(SheetState)를 통째로 읽고 쓴다.
 *
 * - 번호(seq)는 이 저장소 안에서 하나씩 커진다. 베끼기는 목록을 요청하기 전에 begin()으로 번호를 받는다. 마지막으로 읽은
 *   목록이나 지우기(floor)보다 먼저 시작한 베끼기는 언제 끝나든 버린다.
 * - 서버가 마지막으로 알려 준 로그인(login)의 기사 것만 저장한다.
 * - 표시(marks)는 이 휴대폰에서 한 일이라 사본과 따로 둔다. 베끼는 동안 누른 보류도 새 사본에 남는다.
 * - 손님 정보는 AES-GCM으로 암호화한다. 열쇠는 이 휴대폰에서 만들고 내보낼 수 없게(extractable: false) 그 내용 옆에 둔다.
 *   내용을 지우면 열쇠도 지워진다. 화면 잠금이 풀린 휴대폰까지 지켜 주지는 않는다.
 * - 저장소를 쓸 수 없으면 예외를 던진다. 부르는 쪽(browser.ts)이 배송표 없음으로 다룬다.
 */
import {
  type DeliverySheet,
  isSettledBefore,
  isSheetExpired,
  isSheetExplained,
  isSheetStopFinished,
  type ListedStop,
  type SheetContact,
  type SheetDetail,
  type SheetList,
  type SheetMark,
  type SheetMarks,
  type SheetPlace,
} from './policy';

type Sealed = { key: CryptoKey; iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer };
type SealedByOrder = Readonly<Record<string, Sealed>>;
export type SheetCopy = {
  seq: number;
  userId: string;
  receivedAt: number;
  orderIds: string[];
  waitingIds: string[];
  outdated: boolean;
  /** 목록에서 베낀 집 전부(ListedStop[]). */
  stops: Sealed;
  /** seq는 이것을 받은 사본의 번호다. 지금 사본의 것이 아니면 보이되 다시 받는다. */
  contacts: Readonly<Record<string, Sealed & { seq: number }>>;
  places: SealedByOrder;
  memos: SealedByOrder;
};
/** 한 거래가 보는 저장소 전체. 칸은 새 값으로 바꾼다(안에서 고치지 않는다). */
export type SheetState = {
  seq: number;
  /** 이 번호보다 먼저 시작한 베끼기는 버린다. */
  floor: number;
  /** 서버가 알려 준 로그인(없으면 null)과 그것을 묻기 전에 받은 번호. */
  login: { userId: string | null; seq: number };
  copy: SheetCopy | null;
  marks: Readonly<Record<string, SheetMarks & { userId: string }>>;
};
export const EMPTY_STATE: SheetState = {
  seq: 0,
  floor: 0,
  login: { userId: null, seq: 0 },
  copy: null,
  marks: {},
};

/** 저장소. 브라우저는 IndexedDB, 테스트는 메모리다. work는 한 거래 안에서 기다림 없이 끝난다. */
export interface SheetDb {
  transact<T>(work: (state: SheetState) => T): Promise<T>;
}
/** 베끼기 하나. 목록을 요청하기 전에 받는다. */
export type SheetTicket = { seq: number; at: number };
/** 사진을 대기열에 넣음·올라간 것을 봄·버림. */
export type SheetPhotoStep = 'taken' | 'uploaded' | 'discarded';
/** 보류를 누름·받아들여짐·거절됨(4xx), 배송 재개를 누름·받아들여짐·거절됨. */
export type SheetHoldStep = 'sent' | 'saved' | 'rejected';
export type SheetResumeStep = 'sent' | 'saved' | 'rejected';
export type DeliverySheetStore = ReturnType<typeof createDeliverySheetStore>;

async function seal(value: unknown): Promise<Sealed> {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(value));
  return { key, iv, data: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain) };
}

async function unseal<T>(sealed: Sealed | undefined): Promise<T | null> {
  if (!sealed) return null;
  try {
    const { key, iv, data } = sealed;
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
    return JSON.parse(new TextDecoder().decode(plain)) as T;
  } catch {
    return null;
  }
}

/** 고른 주문의 것만 남긴다. 뺄 것이 없으면 그대로 돌려준다. */
function pick<T>(
  record: Readonly<Record<string, T>>,
  keep: (orderId: string, value: T) => boolean,
): Readonly<Record<string, T>> {
  const entries = Object.entries(record);
  const kept = entries.filter(([orderId, value]) => keep(orderId, value));
  return kept.length === entries.length ? record : Object.fromEntries(kept);
}

export function createDeliverySheetStore(db: SheetDb, now: () => number = () => Date.now()) {
  const tick = (state: SheetState) => {
    state.seq += 1;
    return state.seq;
  };
  const erase = (state: SheetState) => {
    state.floor = tick(state);
    state.copy = null;
    state.marks = {};
  };
  const marksOf = (state: Pick<SheetState, 'marks'>, userId: string, orderId: string) => {
    const marks = state.marks[orderId];
    return marks?.userId === userId ? marks : undefined;
  };

  /** 지울 때가 된 것을 지운다: 12시간이 지났거나 모든 집의 사진이 올라간 것을 봤으면 전부, 그런 집은 연락처와 메모. */
  function sweep(state: SheetState): void {
    const { copy } = state;
    if (!copy) return;
    const open = (orderId: string) =>
      !isSheetStopFinished(marksOf(state, copy.userId, orderId) ?? {});
    if (isSheetExpired(copy.receivedAt, now()) || !copy.orderIds.some(open)) {
      erase(state);
      return;
    }
    const contacts = pick(copy.contacts, open);
    const memos = pick(copy.memos, open);
    if (contacts !== copy.contacts || memos !== copy.memos) {
      state.copy = { ...copy, contacts, memos };
    }
  }

  const change = <T>(work: (state: SheetState) => T): Promise<T> =>
    db.transact((state) => {
      sweep(state);
      const result = work(state);
      sweep(state);
      return result;
    });
  const peek = () => change(({ copy, marks }) => ({ copy, marks }));

  function putMark(state: SheetState, userId: string, orderId: string, change: SheetMarks): void {
    // 앞 기사의 늦은 답은 지금 기사의 배송표에 적지 않는다.
    if (state.copy && state.copy.userId !== userId) return;
    const marks = { ...marksOf(state, userId, orderId), ...change, userId };
    const others = pick(state.marks, (id) => id !== orderId);
    state.marks = marks.photo || marks.hold ? { ...others, [orderId]: marks } : others;
  }

  return {
    begin: (): Promise<SheetTicket> => change((state) => ({ seq: tick(state), at: now() })),

    /** 새로 읽은 목록이 사본과 다르고 표시로 설명할 수 없는가. 다르면 새로 베낄 때까지 사본에 적어 둔다. */
    async isChanged(userId: string, ticket: SheetTicket | null, list: SheetList) {
      const seen = await change((state) => {
        if (ticket && ticket.seq < state.floor) return null;
        // 사본과 같거나 번호를 받지 못했더라도 읽은 것을 적는다. 먼저 읽은 목록이 늦게 저장되지 않게 한다.
        state.floor = ticket?.seq ?? tick(state);
        return { copy: state.copy, marks: state.marks, floor: state.floor };
      });
      if (!seen) return false;
      const { copy, marks, floor } = seen;
      if (copy?.userId !== userId) return copy !== null || list.stops.length > 0;
      const stops = await unseal<ListedStop[]>(copy.stops);
      const same =
        stops !== null &&
        isSheetExplained(
          { stops, waitingIds: copy.waitingIds },
          (orderId) => marksOf({ marks }, userId, orderId) ?? {},
          list,
          ticket?.seq ?? null,
        );
      await change((state) => {
        if (state.copy?.seq !== copy.seq || state.copy.outdated === !same) return;
        // 견주는 사이 더 새 목록을 읽었으면 그 답을 따른다.
        if (state.floor !== floor) return;
        state.copy = { ...state.copy, outdated: !same };
      });
      return !same;
    },

    /**
     * 목록을 통째로 저장한다. 더 나중에 읽은 목록이나 지우기가 있거나 이 기사의 로그인이 아니면 버리고 false.
     * 이 목록을 요청하기 전에 결과까지 정해진 표시는 버린다. 메모와 전에 받은 연락처는 같은 주문이면 남긴다.
     * 주소는 이 목록이 더 새로우므로 전에 상세에서 받은 것을 쓰지 않는다.
     * 사진이 올라간 것을 보지 못한 집에 결과를 모르는 재개가 있으면 0곳짜리 목록으로 비우지 않는다. 서버가 재개를 적용하기 전에 읽었을 수 있다.
     */
    async save(userId: string, ticket: SheetTicket, list: SheetList): Promise<boolean> {
      const stops = await seal(list.stops);
      const orderIds = list.stops.map((stop) => stop.orderId);
      return change((state) => {
        if (ticket.seq < state.floor || state.login.userId !== userId) return false;
        const before = state.copy?.userId === userId ? state.copy : null;
        const resuming = Object.values(state.marks).some(
          (marks) =>
            marks.userId === userId &&
            marks.hold &&
            marks.hold.resumes.length > 0 &&
            !isSheetStopFinished(marks),
        );
        if (before && orderIds.length === 0 && resuming) return false;
        const listed = (orderId: string) => orderIds.includes(orderId);
        state.floor = ticket.seq;
        state.marks = Object.fromEntries(
          Object.entries(state.marks).flatMap(([orderId, marks]) => {
            const kept = keepMarks(marks, listed(orderId), ticket.seq);
            return marks.userId === userId && kept ? [[orderId, { ...kept, userId }]] : [];
          }),
        );
        state.copy =
          orderIds.length === 0
            ? null
            : {
                seq: ticket.seq,
                userId,
                receivedAt: ticket.at,
                orderIds,
                waitingIds: list.waitingIds,
                outdated: false,
                stops,
                contacts: pick(before?.contacts ?? {}, listed),
                places: {},
                memos: pick(before?.memos ?? {}, listed),
              };
        return true;
      });
    },

    /** 전화번호와 요청사항을 이 사본에서 아직 받지 못한 집. seq는 지금 사본의 번호다. */
    lacking: (userId: string) =>
      change((state) => {
        const { copy } = state;
        if (copy?.userId !== userId) return null;
        const orderIds = copy.orderIds.filter(
          (orderId) =>
            copy.contacts[orderId]?.seq !== copy.seq &&
            !isSheetStopFinished(marksOf(state, userId, orderId)),
        );
        return { seq: copy.seq, orderIds };
      }),

    /** 이 사본(seq)의 한 집에 상세를 채운다. 그 사이 사본이 바뀌었으면 버리고 false. */
    async fill(seq: number, orderId: string, detail: SheetDetail): Promise<boolean> {
      const contact = await seal(detail.contact);
      const place = detail.place && (await seal(detail.place));
      return change((state) => {
        if (state.copy?.seq !== seq) return false;
        const { contacts, places } = state.copy;
        state.copy = {
          ...state.copy,
          contacts: { ...contacts, [orderId]: { ...contact, seq } },
          places: place ? { ...places, [orderId]: place } : places,
        };
        return true;
      });
    },

    /** 찍은 사진. 올라간 것(uploaded)은 업로드의 성공을 본 코드만 적는다. at은 찍은 때다. */
    photo: (userId: string, orderId: string, step: SheetPhotoStep, at: number) =>
      change((state) => {
        const photo = marksOf(state, userId, orderId)?.photo;
        if (step === 'discarded') {
          if (photo?.settled === null) putMark(state, userId, orderId, { photo: undefined });
        } else if (step === 'uploaded' || photo?.at !== at) {
          const seq = tick(state);
          const settled = step === 'uploaded' ? seq : null;
          putMark(state, userId, orderId, { photo: { at, seq, settled } });
        }
      }),

    /** 누른 보류. at은 누른 때이고, 그 뒤에 다시 누르거나 재개를 눌렀으면 늦게 온 답은 표시를 바꾸지 않는다. */
    hold: (userId: string, orderId: string, step: SheetHoldStep, at: number) =>
      change((state) => {
        const hold = marksOf(state, userId, orderId)?.hold;
        if (step === 'sent') {
          const earlier = hold ? { ...hold, settled: null } : null;
          const mark = { at, seq: tick(state), settled: null, earlier, resumes: [] };
          putMark(state, userId, orderId, { hold: mark });
        } else if (hold?.at === at && hold.resumes.length === 0) {
          putMark(state, userId, orderId, {
            hold:
              step === 'saved' ? { ...hold, settled: tick(state) } : (hold.earlier ?? undefined),
          });
        }
      }),

    /**
     * 보류한 집의 배송 재개. at은 누른 때다. 누른 때부터는 보류돼 있는지 모르고, 받아들여지면 표시를 뗀다. 거절은 그때 누른
     * 재개만 없던 일로 한다(다른 창에서 누른 것의 결과는 여전히 모른다). 재개 뒤에 다시 누른 보류는 건드리지 않는다.
     * 누르거나 받아들여지기 전에 시작한 목록은 그 집을 아직 보류로 읽었을 수 있어 버린다.
     */
    resume: (userId: string, orderId: string, step: SheetResumeStep, at: number) =>
      change((state) => {
        const hold = marksOf(state, userId, orderId)?.hold;
        if (!hold || hold.at > at) return;
        if (step !== 'rejected') state.floor = tick(state);
        const others = hold.resumes.filter((pressed) => pressed !== at);
        const resumes = step === 'sent' ? [...others, at] : others;
        putMark(state, userId, orderId, {
          hold: step === 'saved' ? undefined : { ...hold, resumes },
        });
      }),

    async setMemo(userId: string, orderId: string, memo: string | null): Promise<boolean> {
      const sealed = memo && (await seal(memo));
      return change((state) => {
        const { copy } = state;
        if (copy?.userId !== userId || !copy.orderIds.includes(orderId)) return false;
        if (isSheetStopFinished(marksOf(state, userId, orderId))) return false;
        const memos = sealed
          ? { ...copy.memos, [orderId]: sealed }
          : pick(copy.memos, (id) => id !== orderId);
        state.copy = { ...copy, memos };
        return true;
      });
    },

    /** 로그아웃: 모두 지운다. */
    clear: () =>
      change((state) => {
        erase(state);
        state.login = { userId: null, seq: state.floor };
      }),

    /**
     * 서버가 알려 준 지금 로그인. 다른 기사의 배송표와 표시를 지운다. seq는 서버에 묻기 전에 받은 번호다.
     * 지울 것이 없어도 floor를 올려, 로그인이 끝나거나 바뀌기 전에 시작한 베끼기가 되살리지 못하게 한다. 새 로그인의
     * 첫 베끼기는 이 답보다 먼저 시작했을 수 있어, 바뀌었을 때는 앞 로그인을 확인한 때까지만 올린다.
     */
    confirmLogin: (userId: string | null, seq: number) =>
      change((state) => {
        const before = state.login;
        if (seq < before.seq) return;
        state.login = { userId, seq };
        if (userId === null) state.floor = Math.max(state.floor, seq);
        else if (before.userId !== userId) state.floor = Math.max(state.floor, before.seq);
        if (state.copy?.userId !== userId) state.copy = null;
        state.marks = pick(state.marks, (_, marks) => marks.userId === userId);
      }),

    isEmpty: () => change(({ copy, marks }) => !copy && Object.keys(marks).length === 0),
    /** 서버가 마지막으로 알려 준 로그인. */
    login: () => change(({ login }) => login.userId),

    /** 받아 둔 배송표. 지울 때가 된 것은 먼저 지운다. */
    async read(): Promise<DeliverySheet | null> {
      const { copy, marks } = await peek();
      if (!copy) return null;
      const { userId, receivedAt, outdated, waitingIds } = copy;
      const listed = await unseal<ListedStop[]>(copy.stops);
      if (!listed) return null;
      const stops = await Promise.all(
        listed.map(async (stop) => {
          const { photo, hold } = marksOf({ marks }, userId, stop.orderId) ?? {};
          const [place, contact, memo] = await Promise.all([
            unseal<SheetPlace>(copy.places[stop.orderId]),
            unseal<SheetContact>(copy.contacts[stop.orderId]),
            unseal<string>(copy.memos[stop.orderId]),
          ]);
          return { ...stop, ...place, contact, memo, marks: { photo, hold } };
        }),
      );
      return { userId, receivedAt, outdated, waiting: waitingIds.length, stops };
    },
  };
}

/** 번호 seq로 시작한 새 사본에 남길 표시. 새 사본에 없는 집은 그 뒤에 한 표시만 남긴다. */
function keepMarks(marks: SheetMarks, listed: boolean, seq: number): SheetMarks | null {
  const keep = <T extends SheetMark>(mark: T | undefined) =>
    mark && (listed ? !isSettledBefore(mark, seq) : mark.seq > seq) ? mark : undefined;
  const photo = keep(marks.photo);
  const hold = keep(marks.hold);
  return photo || hold ? { photo, hold } : null;
}

/** 배송표가 없는 이전 버전 앱이 이 이름의 저장소를 지운다. 이름을 바꾸면 되돌렸을 때 휴대폰에 남는다. */
export const SHEET_DB_NAME = 'greenhub-driver-delivery-sheet';
/** 저장 형식을 바꾸면 올린다. 이전 형식은 통째로 지운다. */
const DB_VERSION = 4;
const STORE = 'sheet';
const SLOT = 'current';

/** IndexedDB 저장소. */
export function createIndexedDbSheetDb(factory: IDBFactory): SheetDb {
  let opening: Promise<IDBDatabase> | null = null;
  const open = () => {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(SHEET_DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        for (const name of [...request.result.objectStoreNames]) {
          request.result.deleteObjectStore(name);
        }
        request.result.createObjectStore(STORE);
      };
      request.onsuccess = () => {
        const db = request.result;
        const reopen = () => {
          db.close();
          opening = null;
        };
        db.onversionchange = reopen;
        db.onclose = reopen;
        resolve(db);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('IndexedDB open blocked'));
    }).catch((cause: unknown) => {
      opening = null;
      throw cause;
    });
    return opening;
  };

  return {
    async transact<T>(work: (state: SheetState) => T): Promise<T> {
      const transaction = (await open()).transaction(STORE, 'readwrite');
      const slot = transaction.objectStore(STORE);
      return new Promise<T>((resolve, reject) => {
        let result: { value: T };
        const request = slot.get(SLOT);
        request.onsuccess = () => {
          const saved: SheetState = {
            ...EMPTY_STATE,
            ...(request.result as SheetState | undefined),
          };
          const state = { ...saved };
          try {
            result = { value: work(state) };
            const keys = Object.keys(EMPTY_STATE) as (keyof SheetState)[];
            if (keys.some((key) => state[key] !== saved[key])) slot.put(state, SLOT);
          } catch (cause) {
            reject(cause);
            transaction.abort();
          }
        };
        transaction.oncomplete = () => resolve(result.value);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB aborted'));
      });
    },
  };
}
