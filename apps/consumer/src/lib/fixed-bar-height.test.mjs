import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { FIXED_BAR_HEIGHT_VAR, trackFixedBarHeight } from './fixed-bar-height.ts';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('고정 구매 바의 높이가 바뀔 때마다 문서 루트에 알리고, 바가 사라지면 지운다', () => {
  const style = new Map();
  let resized;
  let watching = null;
  globalThis.document = {
    documentElement: {
      style: {
        setProperty: (name, value) => style.set(name, value),
        removeProperty: (name) => style.delete(name),
      },
    },
  };
  globalThis.ResizeObserver = class {
    constructor(callback) {
      resized = callback;
    }
    observe(target) {
      watching = target;
    }
    disconnect() {
      watching = null;
    }
  };
  try {
    const bar = { offsetHeight: 130 };
    const stop = trackFixedBarHeight(bar);
    assert.equal(watching, bar);
    resized();
    assert.equal(style.get(FIXED_BAR_HEIGHT_VAR), '130px');
    bar.offsetHeight = 257.4;
    resized();
    assert.equal(style.get(FIXED_BAR_HEIGHT_VAR), '258px');
    stop();
    assert.equal(watching, null);
    assert.equal(style.has(FIXED_BAR_HEIGHT_VAR), false);
  } finally {
    delete globalThis.document;
    delete globalThis.ResizeObserver;
  }
});

test('상품·장바구니·결제의 고정 바는 높이를 알리고, 초점이 멈추는 자리는 그 높이만큼 위다', async () => {
  const css = (await read('../app/globals.css')).replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [file, bar] of [
    ['../app/products/[id]/_components/RoundBuyBar.tsx', 'data-buy-bar="round"'],
    ['../app/cart/page.tsx', 'data-purchase-bar="cart"'],
    ['../app/checkout/_components/CheckoutForm.tsx', 'data-purchase-bar="checkout"'],
  ]) {
    const source = await read(file);
    const at = source.indexOf(bar);
    const tag = source.slice(source.lastIndexOf('<div', at), source.indexOf('>', at));
    assert.match(tag, /ref=\{trackFixedBarHeight\}/, file);
    const rule = css.slice(css.indexOf(`html:has([${bar}])`));
    assert.match(
      rule.slice(0, rule.indexOf('}')),
      /scroll-padding-bottom: calc\(var\(--fixed-bar-height, \d+px\) \+ /,
      bar,
    );
  }
});

test('고정 바가 화면보다 길어지면 안의 안내를 줄이지 않고 바 안에서 넘긴다', async () => {
  const frame = await read('../components/PageFrame.tsx');
  const bar = frame.match(/export const PURCHASE_BAR =\s*'([^']+)'/)[1].split(' ');
  // 세로 flex 상자는 높이가 모자라면 안의 상자를 줄인다. 줄어든 결제 실패 안내는 글자가 잘린다.
  for (const name of ['flex-col', 'max-h-[70dvh]', 'overflow-y-auto', '[&>*]:shrink-0'])
    assert.ok(bar.includes(name), name);
});
