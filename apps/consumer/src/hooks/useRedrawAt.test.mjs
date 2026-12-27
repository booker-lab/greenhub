import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../test-support/render.mjs';

const NOW = Date.parse('2027-01-25T23:59:00.000Z');

/** 그 시각을 기다리는 화면. draws는 화면이 스스로 다시 그린 것까지 센 횟수다. */
function waitUntil(t, at) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW });
  const listeners = [];
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener: (_type, listener) => listeners.push(listener),
    removeEventListener() {},
  };
  t.after(() => {
    delete globalThis.document;
  });
  const { load, mount } = createRenderer();
  const { useRedrawAt } = load('@/hooks/useRedrawAt');
  let count = 0;
  const view = mount(function Clock() {
    useRedrawAt(at);
    count += 1;
    return null;
  });
  view.start();
  return {
    listeners,
    draws() {
      view.nodes();
      return count;
    },
  };
}

test('그 시각이 되면 화면을 다시 그리고 더 기다리지 않는다', (t) => {
  const clock = waitUntil(t, '2027-01-26T00:00:00.000Z');
  t.mock.timers.tick(59_999);
  assert.equal(clock.draws(), 1);
  t.mock.timers.tick(1);
  assert.equal(clock.draws(), 2);
  t.mock.timers.tick(3_600_000);
  assert.equal(clock.draws(), 2);
});

test('화면에 돌아오면 다시 그리고, 숨을 때는 그리지 않는다', (t) => {
  const clock = waitUntil(t, '2027-01-26T00:00:00.000Z');
  globalThis.document.visibilityState = 'hidden';
  clock.listeners[0]();
  assert.equal(clock.draws(), 1);
  globalThis.document.visibilityState = 'visible';
  clock.listeners[0]();
  assert.equal(clock.draws(), 2);
});

test('이미 지났거나 읽을 수 없는 시각은 기다리지 않는다', (t) => {
  for (const at of ['2027-01-25T23:59:00.000Z', '이상한 값', null, undefined]) {
    const clock = waitUntil(t, at);
    assert.deepEqual(clock.listeners, [], String(at));
    t.mock.timers.tick(3_600_000);
    assert.equal(clock.draws(), 1, String(at));
    t.mock.timers.reset();
  }
});
