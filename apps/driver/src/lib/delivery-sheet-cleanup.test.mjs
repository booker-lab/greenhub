import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { deleteLeftoverDeliverySheet } from './delivery-sheet-cleanup.ts';

test('앱을 열면 되돌리기 전 버전이 받아 둔 배송표 저장소를 지운다', async () => {
  const deleted = [];
  deleteLeftoverDeliverySheet({ deleteDatabase: (name) => deleted.push(name) });
  assert.deepEqual(deleted, ['greenhub-driver-delivery-sheet']);
  const providers = await readFile(new URL('../app/providers.tsx', import.meta.url), 'utf8');
  assert.match(providers, /useEffect\(\(\) => deleteLeftoverDeliverySheet\(\), \[\]\);/);
});

test('저장소를 쓸 수 없어도 앱은 그대로 열린다', () => {
  assert.doesNotThrow(() => deleteLeftoverDeliverySheet());
  assert.doesNotThrow(() =>
    deleteLeftoverDeliverySheet({
      deleteDatabase: () => {
        throw new Error('blocked');
      },
    }),
  );
});
