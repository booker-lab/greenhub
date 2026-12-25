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
    '@/components/Button': { Button: plain('button') },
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
