// 회차가 바뀌는 때를 보는 시험이 함께 쓰는 회차. 시각은 지금 기준이다.

// 화면은 회차가 바뀔 때(길면 하루 뒤) 다시 읽으려고 타이머를 건다. 그 타이머가 시험을 끝나지 못하게 붙잡지 않게 한다.
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (run, delay, ...args) => {
  const timer = realSetTimeout(run, delay, ...args);
  if (delay > 1000) timer.unref();
  return timer;
};

const HOUR = 3_600_000;
const at = (hours) => new Date(Date.now() + hours * HOUR).toISOString();

const TIMES = {
  ended: { orderOpenAt: -200, orderCloseAt: -30, deliveryEndAt: -1 },
  live: { orderOpenAt: -24, orderCloseAt: 24, deliveryEndAt: 52 },
  later: { orderOpenAt: 24, orderCloseAt: 96, deliveryEndAt: 130 },
};
const KINDS = {
  ended: ['ended', { status: 'COMPLETED', closeReason: 'SCHEDULE_ENDED' }],
  open: ['live', { status: 'OPEN' }],
  full: ['live', { status: 'CLOSED', closeReason: 'CAPACITY' }],
  scheduled: ['later', { status: 'SCHEDULED' }],
};

/** kind: ended(끝남)·open(주문받는 중)·full(자리 참)·scheduled(예정). 상품 하나(p-1)가 들어 있다. */
export function testRound(id, kind, { item = {}, schedule = {}, ...change } = {}) {
  const [times, state] = KINDS[kind];
  const hours = Object.entries(TIMES[times]).map(([key, value]) => [key, at(value)]);
  return {
    id,
    storeId: 's-1',
    name: id,
    ...state,
    schedule: { ...Object.fromEntries(hours), auctionAt: at(0), deliveryStartAt: at(0), ...schedule },
    items: [
      {
        id: `${id}-i1`,
        roundId: id,
        storeId: 's-1',
        productId: 'p-1',
        productNameSnapshot: '만천홍',
        productImageUrlSnapshot: null,
        roundPrice: 30000,
        displayOrder: 0,
        status: 'ACTIVE',
        ...item,
      },
    ],
    ...change,
  };
}

export const cartItemOf = (round, change = {}) => ({
  productId: 'p-1',
  name: '만천홍',
  price: 30000,
  image: '',
  quantity: 2,
  saleType: 'normal',
  deliveryMethod: 'direct',
  storeId: 's-1',
  roundId: round.id,
  roundItemId: `${round.id}-i1`,
  roundPrice: 30000,
  ...change,
});

/** 공개 회차 조회의 대역. listed는 목록에, unlisted는 하나씩 읽을 때만 나온다. down이면 모두 실패한다. */
export function serveRounds({ listed = [], unlisted = [], down = false, other } = {}) {
  const calls = [];
  const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
  globalThis.fetch = async (url, init) => {
    const { pathname } = new URL(url);
    calls.push(pathname);
    if (!pathname.includes('/sale-rounds/public')) return other?.(pathname, init) ?? reply({});
    if (down) return reply({}, 503);
    if (pathname.endsWith('/public')) return reply({ items: listed });
    const round = [...listed, ...unlisted].find(({ id }) => pathname.endsWith(`/${id}`));
    return round ? reply(round) : reply({}, 404);
  };
  return calls;
}

export function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

/** 줄바꿈을 막으려고 넣은 글자를 보통 글로 돌린다. */
export const plainText = (text) => text.replaceAll('\u00a0', ' ').replaceAll('\u2060', '');
