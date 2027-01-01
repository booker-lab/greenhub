// 손님 앱의 상품 상세 미리보기(/preview/product)를 여는 판매자 앱 역할의 시험 페이지.
// 판매자 앱을 띄우지 않고, 그 출처(start.mjs가 손님 앱에 허용한 주소)의 페이지를 브라우저 안에서 대신 답한다.
// 약속: packages/shared/src/product-preview.ts
import { APPS } from './apps.mjs';

/** 시험 페이지의 경로. 화면 기록(finalPath)에 이 경로가 남는다. */
export const PREVIEW_PARENT_PATH = '/__preview-parent';

const READY = 'greenhub:product-preview-ready';
const UPDATE = 'greenhub:product-preview-update';

/** 화면 확인용 판매자 앱의 출처. */
export function sellerHarnessOrigin(host = '127.0.0.1', portOffset = 0) {
  return `http://${host}:${APPS.seller.port + portOffset}`;
}

/**
 * page에 시험 페이지를 열고 준비 신호를 받을 때마다 data를 보낸다. 그려질 때까지 기다린다.
 * 페이지의 window.sendPreview(data)로 값을 바꿔 보낼 수 있다. origin을 주면 다른 출처의 부모가 된다.
 */
export async function openPreviewParent(
  page,
  { appUrl, data, height = 844, origin = sellerHarnessOrigin() },
) {
  const html = `<!doctype html><html lang="ko"><meta charset="utf-8"><title>미리보기 시험</title>
<body style="margin:0"><iframe title="손님 화면" src="${appUrl}/preview/product" style="display:block;width:100%;height:${height}px;border:0"></iframe>
<script>
const app = ${JSON.stringify(new URL(appUrl).origin)};
const frame = document.querySelector('iframe');
let current = ${JSON.stringify(data).replaceAll('<', '\\u003c')};
window.readyCount = 0;
window.sendPreview = (next) => {
  current = next;
  frame.contentWindow.postMessage({ type: '${UPDATE}', data: current }, app);
};
addEventListener('message', (event) => {
  if (event.origin !== app || event.source !== frame.contentWindow || event.data?.type !== '${READY}') return;
  window.readyCount += 1;
  window.sendPreview(current);
});
</script></body></html>`;
  // 대신 답한 페이지는 크롬이 바깥 페이지로 보아, 그 안에서 127.0.0.1을 여는 것을 막는다. 시험 출처에만 허용한다.
  await page.context().grantPermissions(['local-network-access'], { origin });
  await page.route(`${origin}${PREVIEW_PARENT_PATH}`, (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }),
  );
  await page.goto(`${origin}${PREVIEW_PARENT_PATH}`, { waitUntil: 'load', timeout: 180_000 });
}
