import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceLoader } from '../test-support/load-source.mjs';

const { buyAgainPlace, buyAgainPlaceOfOrder } = createSourceLoader()('@/lib/buy-again-place');

const line = (n) => ({ productId: `product-${n}`, roundItemId: `item-${n}` });
const order = (...numbers) => ({ orderItems: numbers.map(line) });

test('사려던 상품이 모두 장바구니에 있을 때만 장바구니로 보낸다', () => {
  const cart = {
    inCart: true,
    href: '/cart',
    label: '장바구니로 가기',
    payLabel: '장바구니에서 다시 결제하기',
    how: '장바구니에서',
  };
  assert.deepEqual(buyAgainPlace([line(1), line(2)], [line(1)]), cart);
  assert.deepEqual(buyAgainPlaceOfOrder([line(1), line(2)], order(1, 2)), cart);
  assert.deepEqual(buyAgainPlaceOfOrder([{ productId: 'old' }], { productId: 'old' }), cart);
});

test('장바구니에 없으면 그 상품 화면으로 보내고 장바구니를 말하지 않는다', () => {
  for (const [name, cart, bought, href] of [
    ['빈 장바구니', [], order(1), '/products/product-1'],
    ['다른 상품만 담음', [line(2)], order(1), '/products/product-1'],
    ['일부만 담음', [line(1)], order(1, 2), '/products/product-2'],
    ['다른 회차에 담음', [{ ...line(1), roundItemId: 'next' }], order(1), '/products/product-1'],
    ['예전 주문', [], { productId: 'a/b' }, '/products/a%2Fb'],
  ]) {
    const place = buyAgainPlaceOfOrder(cart, bought);
    assert.equal(place.href, href, name);
    assert.equal(place.label, '상품 다시 보기', name);
    assert.doesNotMatch(JSON.stringify(place), /장바구니|\/cart/, name);
  }
});

test('무엇을 사려 했는지 모르면 담은 것이 있을 때만 장바구니로, 없으면 홈으로 보낸다', () => {
  assert.equal(buyAgainPlace([line(1)], []).href, '/cart');
  for (const bought of [null, {}, { orderItems: [] }, { orderItems: [{}] }]) {
    const place = buyAgainPlaceOfOrder([], bought);
    assert.deepEqual([place.href, place.label], ['/', '상품 보러 가기']);
  }
});
