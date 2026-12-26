import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const APP = path.dirname(fileURLToPath(import.meta.url));
const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');

/** 화면에서 가장 가까운 page·layout이 정한 브라우저 제목. 상품처럼 서버에서 만들면 'generated'. */
function titleOf(directory) {
  for (let at = directory; ; at = path.dirname(at)) {
    for (const file of ['page.tsx', 'layout.tsx']) {
      const source = read(path.join(at, file));
      if (/export async function generateMetadata/.test(source)) return 'generated';
      const title = source.match(/export const metadata: Metadata = \{\s*title:\s*'([^']+)'/);
      if (title) return title[1];
    }
    if (at === APP) return null;
  }
}

test('화면마다 브라우저 제목이 다르다', () => {
  const titles = new Map();
  for (const entry of readdirSync(APP, { recursive: true, withFileTypes: true })) {
    if (entry.name !== 'page.tsx') continue;
    const route = path.relative(APP, entry.parentPath).split(path.sep).join('/') || '/';
    const title = titleOf(entry.parentPath);
    assert.ok(title, route);
    if (title === 'generated') continue;
    assert.ok(!titles.has(title), `${route}와 ${titles.get(title)}의 제목이 같다: ${title}`);
    titles.set(title, route);
  }
  assert.equal(titles.get('장바구니 | 그린러브'), 'cart');
  assert.equal(titles.get('결제 | 그린러브'), 'checkout');
  assert.equal(titles.get('주문 상세 | 그린러브'), 'mypage/orders/[id]');
});
