import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createRenderer } from '../test-support/render.mjs';

const { load } = createRenderer();

/** 기기 시간대를 바꿔 돌린다. */
function inTimeZone(timeZone, run) {
  const previous = process.env.TZ;
  process.env.TZ = timeZone;
  try {
    return run();
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
}

test('MY 주문 카드의 주문한 날은 기기 시간대와 상관없이 한국 날짜다', () => {
  const { orderCardOrderedLabel } = load('@/lib/order-card-line');
  for (const zone of ['America/New_York', 'Asia/Seoul', 'Pacific/Auckland']) {
    inTimeZone(zone, () => {
      // 한국 시간 11월 6일 00:30과 11월 5일 23:59.
      assert.equal(orderCardOrderedLabel('2026-11-05T15:30:00.000Z'), '11월 6일 주문', zone);
      assert.equal(orderCardOrderedLabel('2026-11-05T14:59:00.000Z'), '11월 5일 주문', zone);
    });
  }
});

test('하루가 지난 알림의 날짜도 한국 날짜다', async () => {
  const { formatKstMonthDay } = load('@/lib/order-delivery-date');
  inTimeZone('America/New_York', () => {
    assert.equal(formatKstMonthDay(new Date('2026-12-31T15:00:00.000Z')), '1월 1일');
  });
  const notifications = await readFile(
    new URL('../app/mypage/notifications/_client.tsx', import.meta.url),
    'utf8',
  );
  assert.match(notifications, /return formatKstMonthDay\(d\);/);
  assert.doesNotMatch(notifications, /getMonth\(\)|getDate\(\)/);
});
