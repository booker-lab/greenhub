import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../test-support/render.mjs';

function shellAt(pathname) {
  const mark = (name) => ({
    __esModule: true,
    default: ({ children }) => ({ type: name, props: { children } }),
  });
  const { load, mount } = createRenderer({
    'next/navigation': { usePathname: () => pathname },
    '@/app/providers': mark('providers'),
    '@/components/BottomNav': mark('bottom-nav'),
    '@/components/OfflineNotice': mark('offline-notice'),
  });
  return mount(load('@/components/AppShell').default, { children: '내용' }).start();
}

test('모든 화면은 로그인 조회·오프라인 안내·하단 메뉴를 싣는다', () => {
  for (const path of ['/', '/login', '/products/p-1', '/preview/product/x', '/Preview/Product']) {
    const types = shellAt(path).map(({ type }) => type);
    assert.deepEqual(types, ['providers', 'offline-notice', 'main', 'bottom-nav'], path);
  }
});

test('판매자 앱 안에 뜨는 미리보기에는 아무것도 싣지 않는다', () => {
  assert.deepEqual(shellAt('/preview/product'), []);
});
