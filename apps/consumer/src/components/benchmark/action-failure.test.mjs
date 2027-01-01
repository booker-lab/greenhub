import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../../test-support/render.mjs';

// 눌렀는데 되지 않은 일은 그 자리에서 알린다: 다음 회차 알림 신청, 배송 지역 확인.

const plain = (type) => (props) => ({ type, props });
const nothing = { __esModule: true, default: () => null };
const tick = () => new Promise((resolve) => setImmediate(resolve));

function open(path, name, stubs, props = {}) {
  const { load, mount } = createRenderer({
    'next/link': { __esModule: true, default: plain('a') },
    'next/navigation': { useRouter: () => ({ push() {} }) },
    'next/script': nothing,
    'next-auth/react': { useSession: () => ({ data: null }), signIn() {} },
    '@/components/Button': { Button: plain('button') },
    '@/hooks/useCart': { useCart: () => ({ addItem() {}, items: [] }) },
    '@/lib/features': { isFeatureOn: () => true },
    ...stubs,
  });
  const screen = mount(load(path)[name], props);
  screen.start();
  return {
    press: async (label) => {
      screen
        .nodes()
        .find((node) => node.type === 'button' && node.text === label)
        .props.onClick();
      await tick();
    },
    alert: () => screen.nodes().find((node) => node.props.role === 'alert')?.text,
  };
}

test('다음 회차 알림을 신청·취소하지 못하면 알리고, 다시 눌러 되면 안내를 지운다', async () => {
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  const ids = new Set();
  let answer = 'error';
  const screen = open(
    '@/app/products/[id]/_components/RoundDirectProductActions',
    'default',
    {
      '@/components/benchmark/KakaoChannelCta': nothing,
      '@/components/benchmark/OptionSheet': nothing,
      '@/components/ConfirmDialog': { ConfirmDialog: () => null },
      './RoundBuyBar': nothing,
      '@/hooks/useBenchmark': {
        useRoundWishlist: () => ({ ids: new Set(), toggle() {} }),
        useRestockSubscriptions: () => ({ ids, toggle: async () => answer }),
      },
    },
    {
      product: { id: 'p-1', name: '만천홍', storeId: 's-1' },
      roundProduct: {
        state: 'closed',
        isPurchasable: false,
        item: { id: 'i-1', roundId: 'r-1', roundPrice: 12000 },
      },
    },
  );
  assert.equal(screen.alert(), undefined);
  await screen.press('다음 회차에 다시 보고 싶어요');
  assert.equal(screen.alert(), '알림을 신청하지 못했어요. 다시 눌러 주세요.');

  answer = 'on';
  await screen.press('다음 회차에 다시 보고 싶어요');
  assert.equal(screen.alert(), undefined);
});

test('주소 찾기를 아직 받지 못했으면 눌렀을 때 알리고, 받은 뒤 누르면 연다', async () => {
  globalThis.window = {};
  const screen = open('@/components/benchmark/CartExtras', 'IcheonPrecheck', {});
  await screen.press('주소로 확인');
  assert.equal(screen.alert(), '주소 찾기를 불러오지 못했어요. 잠시 뒤 다시 눌러 주세요.');

  let opened = 0;
  globalThis.window.daum = {
    Postcode: class {
      open() {
        opened += 1;
      }
    },
  };
  await screen.press('주소로 확인');
  assert.equal(opened, 1);
  assert.equal(screen.alert(), undefined);
});
