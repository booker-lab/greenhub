import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

const SRC = new URL('../../', import.meta.url);
const WORKER = new URL('../../../worker/', import.meta.url);
const read = (path, base = SRC) => readFile(new URL(path, base), 'utf8');

async function sources(base) {
  const found = [];
  for (const path of await readdir(base, { recursive: true })) {
    if (!/\.(?:ts|tsx|js)$/.test(path) || /\.test\./.test(path)) continue;
    const name = path.replaceAll('\\', '/');
    found.push([name, await read(name, base)]);
  }
  return found;
}

test('배송표 저장소를 통째로 지우는 이전 버전용 정리 코드가 이 앱에 함께 들어 있지 않다', async () => {
  // 배송표가 없는 버전의 앱은 열릴 때 이 저장소를 지운다. 두 코드가 함께 있으면 앱을 열 때마다 배송표가 지워진다.
  for (const [path, source] of [...(await sources(SRC)), ...(await sources(WORKER))]) {
    assert.doesNotMatch(source, /deleteDatabase\(/, path);
  }
  assert.match(
    await read('lib/delivery-sheet/store.ts'),
    /SHEET_DB_NAME = 'greenhub-driver-delivery-sheet'/,
  );
});

test('배송표를 바꾸는 곳은 배송 목록·사진 대기열·보류와 재개 셋이다', async () => {
  const callers = (pattern) =>
    all.filter(([, source]) => pattern.test(source)).map(([path]) => path);
  const all = (await sources(SRC)).filter(([path]) => !path.startsWith('lib/delivery-sheet/'));
  assert.deepEqual(callers(/beginSheetCopy|useDeliverySheetSync/), ['app/board/_client.tsx']);
  assert.deepEqual(callers(/markSheetPhoto/), [
    'app/board/[orderId]/photo/pending-photo-client.ts',
  ]);
  assert.deepEqual(callers(/markSheetHold|markSheetResume/), [
    'app/board/[orderId]/order-detail.tsx',
  ]);
});

test('번호는 배송 목록을 요청하기 전에 받고, 응답 전부를 넘긴다', async () => {
  const board = await read('app/board/_client.tsx');
  assert.match(
    board,
    /beginSheetCopy\(\)\s*\.then\(\(ticket\) => \{\s*sheetTicket = ticket;\s*return apiRead\('\/driver\/orders'/,
  );
  assert.match(board, /receiveSheet\(sheetTicket, orders\);/);
});

test('사진이 올라간 것은 업로드의 성공을 본 실행기만 적고, 배송표는 사진 대기열을 읽지 않는다', async () => {
  const queue = await read('app/board/[orderId]/photo/pending-photo-client.ts');
  assert.match(queue, /if \(saved === 'added'\) markSheetPhoto\(entry, 'taken'\);/);
  assert.match(queue, /markSheetPhoto\(photo, 'discarded'\);/);
  assert.match(queue, /onUploaded: \(entry\) => markSheetPhoto\(entry, 'uploaded'\),/);
  assert.equal(queue.match(/'uploaded'/g).length, 1);
  // 배송표에는 이번에 정말 읽은 항목만 넘긴다. 전에 읽은 상태로 갈 집에서 내리지 않는다.
  assert.match(queue, /entries: shown, current: mine \}/);
  assert.match(await read('app/board/_client.tsx'), /photos=\{pendingPhotos\.current\}/);
  assert.match(await read('app/offline-sheet/offline-sheet.tsx'), /photos=\{pending\.current\}/);
  // 표시를 기다리지 않는다. 결과를 돌려주지 않고 예외를 삼킨다.
  assert.doesNotMatch(queue, /await markSheetPhoto/);
  const browser = await read('lib/delivery-sheet/browser.ts');
  assert.match(browser, /const mark = \([^=]*=> Promise<unknown>\): void =>/);
  assert.match(browser, /\} catch \{\s*return false;\s*\}/);
  for (const [path, source] of await sources(new URL('./', import.meta.url))) {
    assert.doesNotMatch(source, /pending-photo-(?:client|store)'/, path);
  }
});

test('화면의 로그인이나 서버가 확인한 로그인이 배송표의 기사와 다르면 그리는 순간부터 돌려주지 않는다', async () => {
  const client = await read('lib/delivery-sheet/client.ts');
  assert.match(client, /sheet: sheetForLogins\(state\.sheet, logins\)/);
  assert.match(
    await read('app/board/_client.tsx'),
    /useDeliverySheet\(session\?\.user\.id \?\? null\)/,
  );
  const offline = await read('app/offline-sheet/offline-sheet.tsx');
  assert.match(
    offline,
    /useDeliverySheet\(\s*session\?\.user\.id,\s*owner === 'asking' \? null : owner,?\s*\)/,
  );
  assert.match(offline, /useState<[^>]*>\('asking'\)/);
  assert.ok(offline.indexOf("if (owner === 'asking')") < offline.indexOf('if (openStop)'));
  assert.match(offline, /confirmSheetOwner\(OWNER_TIMEOUT_MS\)/);
  // 한 번 알게 된 로그인은 그 뒤에 확인하지 못해도 그대로 따른다.
  assert.match(offline, /serverUserId === undefined && known !== 'asking' \? known : serverUserId/);
});

test('메모 입력칸은 주문마다 따로다', async () => {
  const source = await read('app/board/_components/DeliverySheet.tsx');
  assert.match(source, /<CurrentStop\s+key=\{current\.orderId\}/);
  assert.match(source, /<NextStop\s+key=\{stop\.orderId\}/);
});

test('로그인은 어느 화면에서든 확인하고, 확인하지 못했으면 지우지 않는다', async () => {
  const keeper = await read('components/delivery-sheet-keeper.tsx');
  assert.match(keeper, /addEventListener\('visibilitychange', run\)/);
  assert.match(keeper, /addEventListener\('online', run\)/);
  assert.match(
    await read('lib/delivery-sheet/sync.ts'),
    /if \(userId !== undefined\) await store\.confirmLogin\(userId, seq\);/,
  );
  assert.match(
    await read('lib/delivery-sheet/client.ts'),
    /if \(!DELIVERY_SHEET_ENABLED\) \{\s*if \(!empty\) await clearDeliverySheet\(\);/,
  );
  assert.match(await read('app/providers.tsx'), /<DeliverySheetKeeper \/>/);
});

test('표시한 집 묶음은 보류한 집에만 누르면 거는 전화번호를 보이고, 오늘 배송이 아니면 배송일을 보인다', async () => {
  const source = await read('app/board/_components/DeliverySheet.tsx');
  const marked = source.slice(source.indexOf('function MarkedStops('));
  assert.match(
    marked,
    /\{held\.includes\(stop\) && \([\s\S]*?<PhoneLink phone=\{stop\.contact\?\.buyerPhone\} \/>/,
  );
  assert.equal(marked.match(/buyerPhone/g).length, 1);
  assert.match(marked, /\{dayLabel && /);
  assert.match(source, /function PhoneLink[\s\S]*?href=\{`tel:\$\{phone\}`\}/);
});
