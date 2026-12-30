import { describe, expect, it } from 'vitest';
import {
  createFallbackPendingPhotoStore,
  createMemoryPendingPhotoStore,
} from '../../app/board/[orderId]/photo/pending-photo-store';
import {
  type DeliverySheet,
  formatSheetTime,
  groupSheet,
  normalizeSheetMemo,
  type QueuedPhoto,
  readSheetList,
  SHEET_MAX_AGE_MS,
  SHEET_MEMO_MAX_LENGTH,
  type SheetListOrder,
  sheetForLogins,
  sheetMarkLines,
  toSheetOrder,
} from './policy';
import { createDeliverySheetStore, EMPTY_STATE, type SheetDb, type SheetTicket } from './store';
import { confirmLogin, receiveSheetList } from './sync';

const T0 = Date.parse('2027-01-25T22:05:00.000Z'); // 서울 오전 7:05
const MINUTE = 60_000;
const USER = 'driver-1';
const OTHER = 'driver-2';

/** 목록 응답의 한 줄. 전화번호와 요청사항은 없다. */
const row = (id: string, change: Partial<SheetListOrder> = {}): SheetListOrder => ({
  id,
  status: 'DELIVERING',
  deliveryMethod: 'direct',
  assignedToMe: true,
  storeId: 'store-1',
  deliveryDate: '2027-01-25T15:00:00.000Z',
  address: `경기 이천시 가람로 12 ${id}호`,
  deliveryAddress: { address: '경기 이천시 가람로 12' },
  buyerName: '한지우',
  items: [{ productName: '호접란 분홍', quantity: 2 }],
  ...change,
});
const waiting = (id: string) => row(id, { status: 'PREPARING', assignedToMe: false });
const held = (id: string) => row(id, { status: 'DELIVERY_HELD' });
const rows = (...ids: string[]) => ids.map((id) => row(id));
const houses = (count: number) => Array.from({ length: count }, (_, index) => `h${index + 1}`);
const detail = (id: string, change: Record<string, unknown> = {}) => ({
  ...row(id),
  buyerPhone: '010-0000-0004',
  requestNote: '문 앞에 놓아 주세요',
  totalAmount: 39000,
  ...change,
});

/** 휴대폰 하나. 저장소는 메모리이고, 탭마다 저장소 연결을 따로 연다. */
function phone() {
  const clock = { at: T0 };
  let state = EMPTY_STATE;
  let broken = false;
  const db: SheetDb = {
    transact: async (work) => {
      if (broken) throw new Error('QuotaExceeded');
      const next = { ...state };
      const result = work(next);
      state = next;
      return result;
    },
  };
  /** 배송표를 보는 탭의 사진 대기열. */
  let queue: QueuedPhoto[] = [];
  const store = createDeliverySheetStore(db, () => clock.at);

  /** ticket으로 요청한 목록이 지금 도착했다. */
  const arrive = (
    ticket: SheetTicket | null,
    orders: SheetListOrder[],
    change: Partial<Parameters<typeof receiveSheetList>[0]> = {},
  ) =>
    receiveSheetList({
      store,
      userId: USER,
      ticket,
      orders,
      force: false,
      readServerUserId: async () => change.userId ?? USER,
      readDetail: async (id) => detail(id),
      wait: async () => undefined,
      isCurrent: () => true,
      onChanged: () => undefined,
      ...change,
    });
  const receive = async (
    orders: SheetListOrder[],
    change?: Partial<Parameters<typeof receiveSheetList>[0]>,
  ) => arrive(await store.begin(), orders, change);
  /** 신호 없이 앱을 새로 켰다. */
  const restart = () => createDeliverySheetStore(db, () => clock.at).read();
  const shoot = async (orderId: string) => {
    queue.push({ orderId, state: 'waiting' });
    await store.photo(USER, orderId, 'taken', clock.at);
  };
  /** 업로드가 성공한 코드가 하는 일: 배송표에 적고 대기열에서 지운다. */
  const upload = async (orderId: string) => {
    await store.photo(USER, orderId, 'uploaded', clock.at);
    queue = queue.filter((entry) => entry.orderId !== orderId);
  };
  const hold = async (orderId: string, at = clock.at) => {
    await store.hold(USER, orderId, 'sent', at);
    await store.hold(USER, orderId, 'saved', at);
  };
  const lines = async (orderId: string) =>
    sheetMarkLines(stopOf(await restart(), orderId).marks, null);
  const seen = async () => {
    const sheet = await restart();
    const { toDeliver, photographed, held } = groupSheet(sheet, queue);
    const ids = (stops: { orderId: string }[]) => stops.map((stop) => stop.orderId);
    return {
      at: sheet && formatSheetTime(sheet.receivedAt),
      waiting: sheet?.waiting,
      outdated: sheet?.outdated,
      go: ids(toDeliver),
      marked: ids([...photographed, ...held]),
    };
  };
  return {
    clock,
    store,
    setQueue: (next: QueuedPhoto[]) => {
      queue = next;
    },
    arrive,
    receive,
    restart,
    shoot,
    upload,
    hold,
    lines,
    seen,
    state: () => state,
    breakStorage: (value: boolean) => {
      broken = value;
    },
  };
}
const stopOf = (sheet: DeliverySheet | null, orderId: string) => {
  const stop = sheet?.stops.find((item) => item.orderId === orderId);
  if (!stop) throw new Error(`${orderId} 없음`);
  return stop;
};

describe('어긋난 순서에서도 집이 말없이 빠지지 않는다', () => {
  it('배송을 시작하는 중에 읽은 목록은, 아직 배송 중이 아니던 집이 있었다고 알린다', async () => {
    const box = phone();
    const [last, ...before] = houses(15).reverse();
    await box.receive([...rows(...before), waiting(last)]);
    // 마지막 집의 배송 시작 답을 잃고 다시 읽지도 못한 채 앱을 다시 켰다.
    const sheet = await box.seen();
    expect(sheet.go).toHaveLength(14);
    expect(sheet).toMatchObject({ at: '오전 7:05', waiting: 1 });
    await box.receive(rows(last, ...before));
    expect(await box.seen()).toMatchObject({ waiting: 0 });
    expect((await box.seen()).go).toHaveLength(15);
  });

  it('먼저 요청한 14곳 목록이 늦게 와도 15곳 배송표를 바꾸지 못한다', async () => {
    const box = phone();
    const early = await box.store.begin();
    box.clock.at += MINUTE;
    await box.receive(rows(...houses(15)));
    await box.arrive(early, [...rows(...houses(14)), waiting('h15')]);
    expect((await box.seen()).go).toHaveLength(15);
    expect(await box.seen()).toMatchObject({ at: '오전 7:06', waiting: 0, outdated: false });
  });

  it('이전 사본을 위해 읽던 상세가 늦게 와도 새 사본에 섞이지 않는다', async () => {
    const box = phone();
    let answer: ((value: unknown) => void) | null = null;
    let current = true;
    const slow = box.receive(rows('a'), {
      readDetail: () => new Promise((resolve) => (answer = resolve)),
      isCurrent: () => current,
    });
    await expect.poll(() => answer).not.toBeNull();
    current = false;
    const address = '경기 이천시 가람로 12 999호';
    await box.receive([row('a', { address }), row('b')], { readDetail: async () => null });
    (answer as ((value: unknown) => void) | null)?.(detail('a'));
    await slow;
    expect(stopOf(await box.restart(), 'a')).toMatchObject({ address, contact: null });
  });

  it('첫 목록의 로그인 확인이 늦는 사이 더 새 목록이 사본과 같다고 하면, 늦게 끝난 저장이 덮지 못한다', async () => {
    const box = phone();
    await box.receive(rows('a', 'b'));
    const early = await box.store.begin();
    await box.arrive(early, rows('a'), {
      readServerUserId: async () => {
        await box.receive(rows('a', 'b'));
        return USER;
      },
    });
    expect(await box.seen()).toMatchObject({ go: ['a', 'b'], outdated: false });
  });

  it('더 새 목록을 베끼지 못했으면, 먼저 읽은 목록이 늦게 저장돼 그 사실을 지우지 못한다', async () => {
    const box = phone();
    await box.receive(rows('a'));
    const early = await box.store.begin();
    await box.receive(rows('a', 'b', 'c'), { readServerUserId: async () => undefined });
    await box.arrive(early, rows('a', 'b'));
    expect(await box.seen()).toMatchObject({ go: ['a'], outdated: true });
  });

  it('보류가 받아들여진 것을 적지 못하면 갈 집에 두고 모른다고 쓴다', async () => {
    const box = phone();
    await box.receive(rows('a', 'b'));
    await box.store.hold(USER, 'a', 'sent', T0);
    expect((await box.seen()).go).toEqual(['a', 'b']);
    box.breakStorage(true);
    await expect(box.store.hold(USER, 'a', 'saved', T0)).rejects.toThrow();
    box.breakStorage(false);
    expect((await box.seen()).go).toEqual(['a', 'b']);
    expect(await box.lines('a')).toEqual(['오전 7:05에 보류를 눌렀지만 결과를 확인하지 못했어요']);
    // 새 목록이 그 집을 보류로 보이면 새로 베낀다. 모르는 표시로 차이를 설명하지 않는다.
    await box.receive([held('a'), ...rows('b')]);
    expect(await box.seen()).toMatchObject({ go: ['b'], marked: [], waiting: 1 });
  });

  it('배송 재개를 누른 뒤에 늦게 온 보류 성공은 표시를 되살리지 못한다', async () => {
    const box = phone();
    await box.receive(rows('a', 'b'));
    // 재개의 답을 잃음
    await box.hold('a', 1);
    expect((await box.seen()).marked).toEqual(['a']);
    await box.store.resume(USER, 'a', 'sent', 5);
    await box.store.hold(USER, 'a', 'saved', 1);
    expect((await box.seen()).go).toEqual(['a', 'b']);
    expect(await box.lines('a')).toEqual(['배송 재개를 눌렀지만 결과를 확인하지 못했어요']);
    // 재개가 거절되면 보류가 그대로다
    await box.store.resume(USER, 'a', 'rejected', 5);
    expect((await box.seen()).marked).toEqual(['a']);
    // 재개가 받아들여진 뒤
    await box.store.resume(USER, 'a', 'saved', 6);
    await box.store.hold(USER, 'a', 'saved', 1);
    expect((await box.seen()).go).toEqual(['a', 'b']);
    // 다시 보류를 누른 뒤에 앞 보류의 답이 옴
    await box.store.hold(USER, 'a', 'sent', 7);
    await box.store.hold(USER, 'a', 'saved', 1);
    expect((await box.seen()).go).toEqual(['a', 'b']);
  });

  it('베끼는 동안 누른 보류도 새 사본에 남는다', async () => {
    const box = phone();
    const ticket = await box.store.begin();
    await box.hold('a', T0 + MINUTE);
    await box.arrive(ticket, rows('a', 'b'));
    expect(await box.seen()).toMatchObject({ go: ['b'], marked: ['a'] });
  });

  it('사진이 다른 탭의 메모리에만 있으면, 이 탭은 올라간 것으로 보지 않고 아무것도 지우지 않는다', async () => {
    const box = phone();
    await box.receive(rows('a'));
    await box.shoot('a');
    expect((await box.seen()).marked).toEqual(['a']);
    box.setQueue([]);
    expect(await box.seen()).toMatchObject({ go: ['a'], marked: [] });
    expect(stopOf(await box.restart(), 'a').contact).not.toBeNull();
    expect(await box.lines('a')).toEqual([
      '오전 7:05에 사진을 찍었지만 올라갔는지 확인하지 못했어요',
    ]);
  });

  it('올리지 못한 사진은 갈 집에 두고, 버릴 때 표시를 떼지 못해도 완료로 보지 않는다', async () => {
    const box = phone();
    await box.receive(rows(...houses(15)));
    await box.shoot('h1');
    // 늦게 온 403·404로 멈춤
    box.setQueue([{ orderId: 'h1', state: 'failed' }]);
    expect((await box.seen()).go).toHaveLength(15);
    box.breakStorage(true);
    await expect(box.store.photo(USER, 'h1', 'discarded', T0)).rejects.toThrow();
    box.breakStorage(false);
    box.setQueue([]);
    expect((await box.seen()).go).toHaveLength(15);
    expect(stopOf(await box.restart(), 'h1').contact).not.toBeNull();
    await box.store.photo(USER, 'h1', 'discarded', T0);
    expect(await box.lines('h1')).toEqual([]);
  });

  it('두 탭에서 계정이 바뀌면 앞 기사의 것은 보이지 않고, 앞 기사의 탭이 새 배송표를 지우거나 덮지 못한다', async () => {
    const box = phone();
    await box.receive(rows('a'));
    const oldTab = await box.store.begin();
    const opened = await box.restart();
    // 그리는 순간: 화면의 로그인이 바뀌면 저장소를 다시 읽기 전이라도 가린다.
    expect(sheetForLogins(opened, [OTHER])).toBeNull();
    expect(sheetForLogins(opened, [null])).toBeNull();
    await confirmLogin(box.store, async () => OTHER);
    expect(box.state()).toMatchObject({ copy: null, marks: {} });
    await box.receive(rows('z'), { userId: OTHER });
    await box.arrive(oldTab, rows('a'));
    expect(await box.receive(rows('a'), { readServerUserId: async () => OTHER })).toBe(false);
    await box.store.confirmLogin(USER, oldTab.seq);
    expect(await box.restart()).toMatchObject({ userId: OTHER, stops: [{ orderId: 'z' }] });
  });

  it.each(['sent', 'saved'] as const)(
    '남은 집이 모두 보류일 때 재개(%s)하면, 그 전에 요청한 목록이 배송표를 비우지 못한다',
    async (step) => {
      const box = phone();
      await box.receive(rows('a', 'b'));
      await box.hold('a', 1);
      await box.hold('b', 1);
      if (step === 'saved') await box.store.resume(USER, 'a', 'sent', 2);
      const early = await box.store.begin();
      await box.store.resume(USER, 'a', step, 2);
      await box.arrive(early, [held('a'), held('b')]);
      expect(await box.seen()).toMatchObject({ go: ['a'], marked: ['b'] });
      // 재개 뒤에 요청한 목록은 그대로 따른다.
      await box.receive([...rows('a'), held('b')]);
      expect(await box.seen()).toMatchObject({ go: ['a'], outdated: false });
    },
  );

  it('재개의 결과를 모르는 동안에는 그 뒤에 요청한 0곳짜리 목록도 배송표를 비우지 못한다', async () => {
    const box = phone();
    await box.receive(rows('a', 'b'));
    await box.hold('a', 1);
    await box.hold('b', 1);
    await box.store.resume(USER, 'a', 'sent', 2);
    await box.receive([held('a'), held('b')]);
    expect(await box.seen()).toMatchObject({ go: ['a'], marked: ['b'], outdated: true });
    // "다시 받기"를 눌러도 같다.
    await box.receive([held('a'), held('b')], { force: true });
    expect(await box.seen()).toMatchObject({ go: ['a'], marked: ['b'], outdated: true });
    await box.store.resume(USER, 'a', 'saved', 2);
    await box.receive([...rows('a'), held('b')]);
    expect(await box.seen()).toMatchObject({ go: ['a'], outdated: false });
    // 결과를 끝내 모르더라도 받은 지 12시간이 지나면 지운다.
    await box.store.hold(USER, 'a', 'sent', 3);
    await box.store.resume(USER, 'a', 'sent', 4);
    box.clock.at = T0 + 11 * 60 * MINUTE;
    await box.receive([]);
    expect((await box.seen()).go).toEqual(['a']);
    box.clock.at = T0 + 12 * 60 * MINUTE;
    expect(await box.restart()).toBeNull();
  });

  it('재개의 결과를 몰라도 그 집의 사진이 올라간 것을 봤으면, 0곳짜리 목록이 배송표를 비운다', async () => {
    const box = phone();
    await box.receive(rows('a', 'b'));
    await box.hold('a', 1);
    await box.store.resume(USER, 'a', 'sent', 2);
    await box.shoot('a');
    await box.receive([]);
    expect((await box.seen()).waiting).toBe(0);
    await box.upload('a');
    await box.receive([]);
    expect(await box.restart()).toBeNull();
  });

  it('재개가 거절된 뒤에 온 0곳짜리 목록은 배송표를 비운다', async () => {
    const box = phone();
    await box.receive(rows('a', 'b'));
    await box.hold('a', 1);
    await box.hold('b', 1);
    await box.store.resume(USER, 'a', 'sent', 2);
    await box.store.resume(USER, 'a', 'rejected', 2);
    await box.receive([]);
    expect(await box.restart()).toBeNull();
  });

  it('새 목록이 다시 사본과 같아지면, 바뀐 것이 있다는 안내가 풀린 것을 화면에 알린다', async () => {
    const box = phone();
    await box.receive(rows('a', 'b'));
    await box.shoot('a');
    await box.receive(rows('b'), { readServerUserId: async () => undefined });
    expect(await box.seen()).toMatchObject({ outdated: true });
    await box.upload('a');
    const shown: (boolean | undefined)[] = [];
    await box.receive(rows('b'), { onChanged: () => shown.push(box.state().copy?.outdated) });
    expect(shown).toEqual([false]);
  });

  it('다른 창에서 누른 재개가 거절돼도, 결과를 모르는 앞선 재개는 그대로 남는다', async () => {
    const box = phone();
    await box.receive(rows('a', 'b'));
    await box.hold('a', 1);
    // 첫 재개는 서버에 적용됐지만 답을 잃었고, 둘째는 409다.
    await box.store.resume(USER, 'a', 'sent', 2);
    await box.store.resume(USER, 'a', 'sent', 3);
    await box.store.resume(USER, 'a', 'rejected', 3);
    expect((await box.seen()).go).toEqual(['a', 'b']);
    expect(await box.lines('a')).toEqual(['배송 재개를 눌렀지만 결과를 확인하지 못했어요']);
    // 첫 재개도 거절된 것을 보면 보류가 그대로다.
    await box.store.resume(USER, 'a', 'rejected', 2);
    expect((await box.seen()).marked).toEqual(['a']);
    // 재개 뒤에 다시 누른 보류는 그 재개의 늦은 답이 건드리지 않는다.
    await box.hold('a', 5);
    await box.store.resume(USER, 'a', 'saved', 4);
    expect((await box.seen()).marked).toEqual(['a']);
  });

  it('사진 대기열을 읽지 못하면, 전에 읽은 대기 상태로 갈 집에서 내리지 않는다', async () => {
    const box = phone();
    await box.receive(rows('a'));
    await box.shoot('a');
    expect((await box.seen()).marked).toEqual(['a']);
    // 휴대폰 저장소를 읽지 못한 대기열이 이번에 읽은 항목(usePendingPhotos의 current)은 비어 있다.
    const broken = createFallbackPendingPhotoStore({
      ...createMemoryPendingPhotoStore(),
      list: async () => ({ entries: [], unread: true }),
    });
    box.setQueue((await broken.list()).entries);
    expect((await box.seen()).go).toEqual(['a']);
    expect(await box.lines('a')).toEqual([
      '오전 7:05에 사진을 찍었지만 올라갔는지 확인하지 못했어요',
    ]);
  });

  it('앞 기사의 늦은 업로드 성공은 새 기사의 배송표에 적히지 않고, 남은 표시도 배송표를 지우지 않는다', async () => {
    const box = phone();
    await box.receive(rows('a'));
    await box.store.clear();
    // 새 기사의 첫 목록을 베끼기 전에 온 것
    await box.store.photo(USER, 'a', 'uploaded', T0);
    await confirmLogin(box.store, async () => OTHER);
    expect(box.state().marks).toEqual({});
    await box.receive(rows(...houses(15)), { userId: OTHER });
    // 베낀 뒤에 온 것
    await box.store.photo(USER, 'h1', 'uploaded', T0);
    expect(box.state().marks).toEqual({});
    await confirmLogin(box.store, async () => OTHER);
    expect(await box.seen()).toMatchObject({ go: { length: 15 } });
  });

  it('번호를 받지 못하고 읽은 목록이 사본과 달랐으면, 먼저 시작한 저장이 그 안내를 지우지 못한다', async () => {
    const box = phone();
    await box.receive(rows(...houses(13)));
    const early = await box.store.begin();
    await box.arrive(early, rows(...houses(14)), {
      readServerUserId: async () => {
        expect(await box.arrive(null, rows(...houses(15)))).toBe(false);
        return USER;
      },
    });
    expect(await box.seen()).toMatchObject({ go: { length: 13 }, outdated: true });
    // 번호를 받은 다음 목록은 저장된다.
    await box.receive(rows(...houses(15)));
    expect(await box.seen()).toMatchObject({ go: { length: 15 }, outdated: false });
  });

  it('화면의 로그인과 서버가 확인한 기사 가운데 하나라도 다르면 보이지 않는다', async () => {
    const box = phone();
    await box.receive(rows('a'));
    const sheet = await box.restart();
    expect(sheetForLogins(sheet, [USER, USER])).toBe(sheet);
    expect(sheetForLogins(sheet, [undefined, USER])).toBe(sheet);
    expect(sheetForLogins(sheet, [OTHER, USER])).toBeNull();
    expect(sheetForLogins(sheet, [USER, OTHER])).toBeNull();
    expect(sheetForLogins(sheet, [undefined, null])).toBeNull();
  });

  it.each([null, OTHER])(
    '목록을 받다가 서버의 로그인이 %s이면 있던 것을 지우고, 앞서 시작한 저장도 버린다',
    async (login) => {
      const box = phone();
      await box.receive(rows('a'));
      const early = await box.store.begin();
      const readServerUserId = async () => login;
      expect(await box.receive(rows('a', 'b'), { readServerUserId })).toBe(false);
      expect(await box.restart()).toBeNull();
      // 이미 확인을 마친 앞 저장이 이제 도착한다. 같은 기사가 다시 로그인해도 같다.
      const list = readSheetList(rows('a'));
      expect(await box.store.save(USER, early, list)).toBe(false);
      await confirmLogin(box.store, async () => USER);
      expect(await box.store.save(USER, early, list)).toBe(false);
    },
  );

  it('지울 것이 없어도, 다른 기사를 확인한 뒤에는 앞 기사의 늦은 저장을 받지 않는다', async () => {
    const box = phone();
    await confirmLogin(box.store, async () => USER);
    const early = await box.store.begin();
    // 새 기사의 첫 목록은 로그인 확인보다 먼저 시작했어도 저장된다.
    const first = await box.store.begin();
    await confirmLogin(box.store, async () => OTHER);
    expect(await box.store.save(USER, early, readSheetList(rows('a')))).toBe(false);
    await box.arrive(first, rows('z'), { userId: OTHER });
    expect(await box.restart()).toMatchObject({ userId: OTHER });
  });
});

describe('가. 베끼기', () => {
  it('1. 목록 응답 하나에서 배송 중인 회차 직배송 집을 모두 넣고, 금액 등 다른 칸은 버린다', async () => {
    const list = readSheetList([
      { ...row('a'), totalAmount: 39000 } as SheetListOrder,
      row('b', { address: null }),
      row('hub', { deliveryMethod: 'hub' }),
      row('old', { deliveryDate: null }),
    ]);
    expect(list).toEqual({
      stops: [
        {
          orderId: 'a',
          storeId: 'store-1',
          deliveryDate: '2027-01-25T15:00:00.000Z',
          address: '경기 이천시 가람로 12 a호',
          baseAddress: '경기 이천시 가람로 12',
          buyerName: '한지우',
          items: ['호접란 분홍 · 2개'],
        },
        expect.objectContaining({ orderId: 'b', address: '' }),
      ],
      waitingIds: [],
    });
  });

  it('2. 상세는 전화번호·요청사항·나중에 읽은 주소만 채우고, 못 받아도 집은 남는다', async () => {
    const box = phone();
    const address = '경기 이천시 가람로 12 999호';
    const asked: string[] = [];
    await box.receive(rows('a', 'b', 'c'), {
      readDetail: async (id) => {
        asked.push(id);
        if (id === 'a') return detail('a', { address });
        // 못 받음 / 더는 내 주문이 아니라 동까지만 온 주소
        return id === 'b' ? null : detail('c', { assignedToMe: false, address: '경기 이천시' });
      },
    });
    const sheet = await box.restart();
    expect(stopOf(sheet, 'a')).toMatchObject({
      address,
      contact: { buyerPhone: '010-0000-0004', requestNote: '문 앞에 놓아 주세요' },
    });
    expect(stopOf(sheet, 'b').contact).toBeNull();
    expect(stopOf(sheet, 'c')).toMatchObject({ address: row('c').address, contact: null });
    expect(groupSheet(sheet)).toMatchObject({ lacking: 2, toDeliver: { length: 3 } });
    expect(asked.filter((id) => id === 'b')).toHaveLength(3);
    // 같은 목록을 다시 읽으면 새로 베끼지 않고 못 받은 것만 채운다.
    asked.length = 0;
    box.clock.at += MINUTE;
    await box.receive(rows('a', 'b', 'c'), {
      readDetail: async (id) => {
        asked.push(id);
        return detail(id);
      },
    });
    expect(asked).toEqual(['b', 'c']);
    expect(await box.seen()).toMatchObject({ at: '오전 7:05' });
  });

  it('2. 새로 베끼고 상세를 하나도 못 받아도 전에 받은 전화번호가 보이고, 주소는 새 목록의 것이다', async () => {
    const box = phone();
    await box.receive(rows('a', 'b'), {
      readDetail: async (id) => detail(id, { address: '상세의 옛 주소' }),
    });
    const address = '경기 이천시 가람로 12 999호';
    await box.receive([row('a', { address }), ...rows('b', 'c')], { readDetail: async () => null });
    const sheet = await box.restart();
    expect(stopOf(sheet, 'a')).toMatchObject({
      address,
      contact: { buyerPhone: '010-0000-0004', requestNote: '문 앞에 놓아 주세요' },
    });
    expect(stopOf(sheet, 'b').address).toBe(row('b').address);
    expect(stopOf(sheet, 'c').contact).toBeNull();
    expect(groupSheet(sheet).lacking).toBe(1);
  });

  it('2. 새로 베낀 뒤 상세를 받으면 전화번호와 요청사항이 새것으로 바뀐다', async () => {
    const box = phone();
    await box.receive(rows('a'));
    const change = { buyerPhone: '010-0000-0009', requestNote: null };
    await box.receive(rows('a', 'b'), { readDetail: async (id) => detail(id, change) });
    expect(stopOf(await box.restart(), 'a').contact).toEqual(change);
  });

  it('3. 시작하지 않은 집과 보류한 집의 수를 함께 적는다', async () => {
    const box = phone();
    await box.receive([...rows('a'), waiting('b'), held('c')]);
    expect(await box.seen()).toMatchObject({ go: ['a'], waiting: 2 });
  });

  it('4. 로그아웃보다 먼저 시작한 베끼기는 버린다', async () => {
    const box = phone();
    await box.receive(rows('a'));
    const ticket = await box.store.begin();
    await box.store.clear();
    await box.arrive(ticket, rows('a', 'b'));
    expect(await box.restart()).toBeNull();
    await box.receive(rows('a', 'b'));
    expect((await box.seen()).go).toEqual(['a', 'b']);
  });

  it('5. 표시로 설명되는 차이면 새로 베끼지 않고, 아니면 통째로 새로 베낀다', async () => {
    const box = phone();
    await box.receive(rows('a', 'b', 'c'));
    await box.shoot('a');
    await box.upload('a');
    await box.hold('b');
    const later = async (orders: SheetListOrder[], force = false) => {
      box.clock.at += MINUTE;
      await box.receive(orders, { force });
      return (await box.seen()).at;
    };
    expect(await later([held('b'), ...rows('c')])).toBe('오전 7:05');
    // 보류한 집이 다시 배송 중이다 / 주소가 바뀌었다 / 표시 없이 빠졌다
    expect(await later(rows('b', 'c'))).toBe('오전 7:07');
    expect((await box.seen()).go).toEqual(['b', 'c']);
    expect(await later([row('b', { address: '다른 곳' }), row('c')])).toBe('오전 7:08');
    expect(await later(rows('c'))).toBe('오전 7:09');
    expect(await later(rows('c'))).toBe('오전 7:09');
    expect(await later(rows('c'), true)).toBe('오전 7:11');
  });
});

describe('나. 보이기', () => {
  it('6. 받은 때는 목록을 요청한 때다', async () => {
    const box = phone();
    const ticket = await box.store.begin();
    box.clock.at += 10 * MINUTE;
    await box.arrive(ticket, rows('a'));
    expect(await box.seen()).toMatchObject({ at: '오전 7:05', waiting: 0 });
  });

  it('7. 상세가 보류·완료·없는 주문이라고 해도 사본의 집을 빼거나 가리지 않는다', async () => {
    const box = phone();
    const payloads: Record<string, unknown> = {
      a: detail('a', { status: 'DELIVERY_HELD' }),
      b: detail('b', { status: 'DELIVERED' }),
      c: null,
    };
    await box.receive(rows('a', 'b', 'c'), { readDetail: async (id) => payloads[id] });
    expect((await box.seen()).go).toEqual(['a', 'b', 'c']);
  });

  it('8. 다른 것을 아는데 새로 베끼지 못했으면 옛 사본에 적어 두고, 다시 켜도 안다', async () => {
    const box = phone();
    await box.receive(rows('a'));
    const failed = await box.receive(rows('a', 'b'), { readServerUserId: async () => undefined });
    expect(failed).toBe(false);
    expect(await box.seen()).toMatchObject({ go: ['a'], outdated: true });
    // 번호를 받지 못한 목록도 견주기는 한다.
    expect(await box.arrive(null, rows('a', 'b'))).toBe(false);
    await box.receive(rows('a', 'b'));
    expect(await box.seen()).toMatchObject({ go: ['a', 'b'], outdated: false });
  });
});

describe('다. 표시', () => {
  it('9. 결과를 직접 본 집만 갈 집에서 내려가고, 때와 주소는 계속 보인다', async () => {
    const box = phone();
    await box.receive(rows('a', 'b', 'c'));
    box.clock.at = T0 + 26 * MINUTE;
    await box.shoot('a');
    await box.upload('a');
    await box.hold('b', T0 + 35 * MINUTE);
    const sheet = await box.restart();
    const { toDeliver, photographed, held: heldStops } = groupSheet(sheet);
    expect(toDeliver.map((stop) => stop.orderId)).toEqual(['c']);
    expect(photographed.map((stop) => stop.address)).toEqual([row('a').address]);
    expect(heldStops.map((stop) => stop.address)).toEqual([row('b').address]);
    expect(await box.lines('a')).toEqual(['사진 찍음 오전 7:31']);
    expect(await box.lines('b')).toEqual(['보류 누름 오전 7:40']);
    // 표시를 적지 못한 사진도 이 탭의 대기열에 있으면 내려간다.
    box.setQueue([{ orderId: 'c', state: 'waiting' }]);
    expect((await box.seen()).go).toEqual([]);
    expect(sheetMarkLines({}, { at: T0, label: '사진 올리는 중' })).toEqual([
      '사진 찍음 오전 7:05 · 사진 올리는 중',
    ]);
  });

  it('10. 거절된 보류는 표시를 떼고, 앞서 누른 보류의 결과를 모르면 모른다고 남긴다', async () => {
    const box = phone();
    await box.receive(rows('a', 'b'));
    await box.store.hold(USER, 'a', 'sent', 1);
    await box.store.hold(USER, 'a', 'rejected', 1);
    expect(await box.lines('a')).toEqual([]);
    await box.store.hold(USER, 'a', 'sent', T0);
    await box.store.hold(USER, 'a', 'sent', T0 + 10 * MINUTE);
    await box.store.hold(USER, 'a', 'rejected', T0 + 10 * MINUTE);
    expect(await box.lines('a')).toEqual(['오전 7:05에 보류를 눌렀지만 결과를 확인하지 못했어요']);
    expect((await box.seen()).go).toEqual(['a', 'b']);
  });

  it('11. 새 사본은 그 전에 결과까지 정해진 표시를 버리고, 뒤의 표시·모르는 표시·메모는 남긴다', async () => {
    const box = phone();
    await box.receive(rows('a', 'b', 'c'));
    await box.store.setMemo(USER, 'a', '105동으로 바뀜');
    await box.hold('a');
    await box.store.hold(USER, 'b', 'sent', T0);
    const ticket = await box.store.begin();
    await box.hold('c');
    await box.arrive(ticket, rows('a', 'b', 'c', 'd'));
    expect(await box.seen()).toMatchObject({ go: ['a', 'b', 'd'], marked: ['c'] });
    expect(stopOf(await box.restart(), 'a').memo).toBe('105동으로 바뀜');
  });
});

describe('라. 지우기', () => {
  it('13. 받은 지 12시간이 지나면 보이기 전에 모두 지운다', async () => {
    const box = phone();
    await box.receive(rows('a', 'b'));
    box.clock.at = T0 + SHEET_MAX_AGE_MS - 1;
    expect((await box.seen()).go).toHaveLength(2);
    box.clock.at += 1;
    expect(await box.restart()).toBeNull();
    expect(box.state()).toMatchObject({ copy: null, marks: {} });
    // 시계가 5분 넘게 되돌아가 받은 때를 믿을 수 없어도 같다.
    const received = box.clock.at;
    await box.receive(rows('a'));
    box.clock.at = received - 5 * MINUTE;
    expect(await box.restart()).not.toBeNull();
    box.clock.at -= 1;
    expect(await box.restart()).toBeNull();
  });

  it('14. 사진이 올라간 집은 전화번호·요청사항·메모를 지우고, 모두 올라가면 전부 지운다', async () => {
    const box = phone();
    await box.receive(rows('a', 'b'));
    await box.store.setMemo(USER, 'a', '후문으로');
    await box.shoot('a');
    await box.upload('a');
    const stop = stopOf(await box.restart(), 'a');
    expect(stop).toMatchObject({ contact: null, memo: null, address: row('a').address });
    expect(Object.keys(box.state().copy?.contacts ?? {})).toEqual(['b']);
    expect(await box.store.setMemo(USER, 'a', '다시')).toBe(false);
    const ticket = await box.store.begin();
    await box.shoot('b');
    await box.upload('b');
    expect(await box.restart()).toBeNull();
    // 그 전에 요청한 목록이 늦게 와도 다녀온 집을 되살리지 않는다.
    await box.arrive(ticket, rows('b'));
    expect(await box.restart()).toBeNull();
  });

  it('15. 로그아웃하면 모두 지우고, 로그인을 확인하지 못한 것만으로는 지우거나 가리지 않는다', async () => {
    const box = phone();
    await box.receive(rows('a'));
    await confirmLogin(box.store, async () => undefined);
    await confirmLogin(box.store, async () => USER);
    expect(sheetForLogins(await box.restart(), [undefined, undefined])).not.toBeNull();
    await confirmLogin(box.store, async () => null);
    expect(await box.store.isEmpty()).toBe(true);
  });
});

describe('담는 방법', () => {
  it('손님 정보를 글자 그대로 남기지 않고, 열쇠는 내보낼 수 없다', async () => {
    const box = phone();
    await box.receive(rows('a'));
    await box.store.setMemo(USER, 'a', '105동으로 바뀜');
    const { copy } = box.state();
    if (!copy) throw new Error('copy');
    const sealed = [copy.stops, copy.contacts.a, copy.places.a, copy.memos.a];
    const bytes = sealed.map((item) => new TextDecoder().decode(item.data)).join();
    for (const secret of ['010-0000-0004', '한지우', '가람로', '문 앞', '105동']) {
      expect(bytes + JSON.stringify(box.state())).not.toContain(secret);
    }
    for (const { key } of sealed) {
      expect(key.extractable).toBe(false);
      await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
    }
  });

  it('촬영 화면에는 보류 이력을 모르는 주문으로 넘겨 보내기 전에 서버에서 확인하게 한다', () => {
    const [stop] = readSheetList(rows('a')).stops;
    expect(toSheetOrder(stop)).not.toHaveProperty('deliveryHoldAt');
  });

  it('메모는 한 줄로 줄이고 빈 메모는 없음으로 둔다', () => {
    expect(normalizeSheetMemo('  105동으로\n 바뀜 ')).toBe('105동으로 바뀜');
    expect(normalizeSheetMemo('   ')).toBeNull();
    expect(normalizeSheetMemo('가'.repeat(500))).toHaveLength(SHEET_MEMO_MAX_LENGTH);
  });
});
