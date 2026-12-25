import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../../test-support/render.mjs';

const plain = (type) => (props) => ({ type, props });

test('배송이 끝난 주문의 "관리법 보기"는 상품 화면이 그려진 뒤 관리법 자리로 옮긴다', () => {
  const { load, mount } = createRenderer({
    'next/link': { __esModule: true, default: plain('a') },
    'next/navigation': { useRouter: () => ({ push() {} }) },
    'next-auth/react': { useSession: () => ({ data: null }) },
    'lucide-react': new Proxy({}, { get: () => () => null }),
    '@/components/LoadingButton': { LoadingButton: plain('button') },
    '@/components/PageFrame': { SECTION_TITLE: '', TITLE_STYLE: {} },
    '@/components/ResilientImage': { __esModule: true, default: () => null },
    '@/hooks/useCart': { useCart: () => ({ addItem() {} }) },
    '@/hooks/useSaleRounds': { useSaleRounds: () => ({ currentRound: null }) },
    '@/lib/features': { isFeatureOn: (key) => key === 'care-guide' },
    './OrderReviews': { __esModule: true, default: () => null },
    './RoundProductPhotos': { DETAIL_PHOTO_SIZES: '' },
    './SizeDrawing': { __esModule: true, default: () => null },
  });
  const order = mount(load('@/components/benchmark/OrderDetailExtras').default, {
    orderId: 'o-1',
    storeId: 's-1',
    status: 'DELIVERED',
    isRoundOrder: true,
    items: [{ id: 'oi-1', productName: '만천홍' }],
    extras: { items: [{ id: 'oi-1', productId: 'p-1', quantity: 1 }] },
  });
  const link = order.start().find((node) => node.type === 'a');
  assert.match(link.text, /관리법 보기/);
  const { hash, pathname } = new URL(link.props.href, 'https://shop.example.test');
  assert.equal(pathname, '/products/p-1');

  const { CareGuide } = load('@/app/products/[id]/_components/RoundDetailSections');
  const guide = { rows: [{ key: 'watering', label: '물 주기', text: '열흘에 한 번' }] };
  const openProduct = (at) => {
    const scrolled = [];
    globalThis.window = { location: { hash: at } };
    globalThis.document = {
      getElementById: (id) => ({ scrollIntoView: () => scrolled.push(id) }),
    };
    const nodes = mount(CareGuide, { guide }).start();
    const title = nodes.find((node) => node.type === 'h2');
    return { scrolled, titleId: title.props.id };
  };
  const linked = openProduct(hash);
  assert.equal(hash, `#${linked.titleId}`);
  assert.deepEqual(linked.scrolled, [linked.titleId]);
  // 주소에 자리가 없거나 다른 자리면 옮기지 않는다.
  assert.deepEqual(openProduct('').scrolled, []);
  assert.deepEqual(openProduct('#reviews-title').scrolled, []);
});

const tick = () => new Promise((resolve) => setImmediate(resolve));

/** 다시 주문하기. 옵션 확인의 답이 오는 때와 누르는 때만 바꾼다. */
function openReorder(t, { addResult = { ok: true } } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const answers = [];
  const cart = [];
  const visits = [];
  const roundItem = (n) => ({
    id: `item-${n}`,
    roundId: 'round-1',
    storeId: 's-1',
    productId: `p-${n}`,
    productNameSnapshot: `상품 ${n}`,
    roundPrice: 10000,
    status: 'ACTIVE',
  });
  const { load, mount } = createRenderer({
    'next/link': { __esModule: true, default: plain('a') },
    'next/navigation': { useRouter: () => ({ push: (href) => visits.push(href) }) },
    'next-auth/react': { useSession: () => ({ data: null }) },
    '@/components/LoadingButton': {
      LoadingButton: ({ loading, disabled, ...props }) => ({
        type: 'button',
        props: { ...props, disabled: loading || disabled, 'aria-busy': loading || undefined },
      }),
    },
    '@/components/PageFrame': { SECTION_TITLE: '', TITLE_STYLE: {} },
    '@/hooks/useCart': {
      useCart: () => ({
        addItem: (input) => {
          if (addResult.ok) cart.push([input.roundItemId, input.quantity]);
          return addResult;
        },
      }),
    },
    '@/hooks/useSaleRounds': {
      useSaleRounds: () => ({
        currentRound: { id: 'round-1', status: 'OPEN', items: [roundItem(1), roundItem(2)] },
      }),
    },
    '@/lib/features': { isFeatureOn: (key) => key === 'reorder' },
    '@/lib/round-quick-add-options': {
      fetchNeedsOptionChoice: () =>
        new Promise((resolve, reject) => answers.push({ resolve, reject })),
    },
    './OrderReviews': { __esModule: true, default: () => null },
  });
  const screen = mount(load('@/components/benchmark/OrderDetailExtras').default, {
    orderId: 'o-1',
    storeId: 's-1',
    status: 'DELIVERED',
    isRoundOrder: true,
    items: [
      { id: 'oi-1', productName: '상품 1' },
      { id: 'oi-2', productName: '상품 2' },
    ],
    extras: {
      items: [
        { id: 'oi-1', productId: 'p-1', quantity: 1 },
        { id: 'oi-2', productId: 'p-2', quantity: 3 },
      ],
    },
  });
  screen.start();
  const button = () => screen.nodes().find((node) => node.type === 'button');
  return {
    cart,
    visits,
    answers,
    button,
    text: () =>
      screen
        .nodes()
        .map((node) => node.text)
        .join(' '),
    // 다시 그리기 전에 이어진 누름도 받아야 하므로, 화면이 버튼을 꺼도 같은 처리기를 부른다.
    press: () => void button().props.onClick(),
    settle: async (kind, value) => {
      for (const answer of answers.splice(0)) answer[kind](value);
      await tick();
    },
    pass: async (ms) => {
      t.mock.timers.tick(ms);
      await tick();
    },
  };
}

test('다시 주문하기는 옵션 확인을 기다리는 동안 다시 눌러도 한 번만 담고, 그동안 처리 중으로 보인다', async (t) => {
  const order = openReorder(t);
  const first = order.button().props.onClick;
  void first();
  void first();
  assert.equal(order.button().props['aria-busy'], true);
  await order.pass(1500);
  order.press();
  assert.equal(order.answers.length, 2);
  await order.settle('resolve', false);
  assert.deepEqual(order.cart, [
    ['item-1', 1],
    ['item-2', 3],
  ]);
  assert.deepEqual(order.visits, ['/cart']);
  // 장바구니로 옮겨 가는 동안에도 다시 담지 않는다.
  await order.pass(1500);
  order.press();
  await order.settle('resolve', false);
  assert.equal(order.cart.length, 2);
});

test('다시 주문하기는 담지 못하면 이유를 알리고, 잠시 뒤 다시 누를 수 있다', async (t) => {
  const order = openReorder(t);
  order.press();
  await order.settle('resolve', true);
  assert.match(order.text(), /옵션을 골라야 하는 상품 2개/);
  // 확인이 바로 끝나도 잇달아 누른 두 번째는 받지 않는다.
  await order.pass(300);
  order.press();
  assert.equal(order.answers.length, 0);
  await order.pass(400);
  assert.equal(order.button().props.disabled, false);

  // 옵션 확인이 실패해도 버튼이 멈추지 않는다.
  order.press();
  await order.settle('reject', new Error('연결 끊김'));
  assert.match(order.text(), /장바구니에 담지 못했어요/);
  await order.pass(700);
  assert.equal(order.button().props.disabled, false);
  order.press();
  await order.settle('resolve', false);
  assert.deepEqual(order.visits, ['/cart']);
});
