import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../test-support/render.mjs';

/** 조회가 실패한 화면. 다시 부르면 불러오는 중이 되고, 그 조회도 실패한 것으로 돌릴 수 있다. */
function failedScreen(t, { failed = true, failsAtOnce = false } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(Math, 'random', () => 0);
  const listeners = {};
  const listen = (type, listener) => {
    listeners[type] = listener;
  };
  const unlisten = (type, listener) => {
    if (listeners[type] === listener) delete listeners[type];
  };
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener: listen,
    removeEventListener: unlisten,
  };
  globalThis.addEventListener = listen;
  globalThis.removeEventListener = unlisten;
  t.after(() => {
    delete globalThis.document;
    delete globalThis.addEventListener;
    delete globalThis.removeEventListener;
  });
  const { load, mount } = createRenderer();
  const { useAutoRetry, AUTO_RETRY_LIMIT } = load('@/hooks/useAutoRetry');
  let isFailed = failed;
  let calls = 0;
  let retrying = null;
  const view = mount(function Screen({ version }) {
    void version;
    retrying = useAutoRetry(
      isFailed
        ? () => {
            calls += 1;
            isFailed = failsAtOnce;
          }
        : null,
    );
    return null;
  });
  view.start();
  let version = 0;
  const redraw = () => view.update({ version: ++version });
  return {
    listeners,
    limit: AUTO_RETRY_LIMIT,
    calls: () => calls,
    retrying: () => retrying,
    redraw,
    /** 다시 부른 조회가 또 실패했다. */
    failAgain() {
      redraw();
      isFailed = true;
      redraw();
    },
  };
}

test('실패한 채로 켜 두면 5초 뒤, 그다음부터 12초마다 저절로 다시 부른다', (t) => {
  const screen = failedScreen(t);
  assert.equal(screen.retrying(), true);
  t.mock.timers.tick(4_999);
  assert.equal(screen.calls(), 0);
  t.mock.timers.tick(1);
  assert.equal(screen.calls(), 1);
  screen.failAgain();
  t.mock.timers.tick(11_999);
  assert.equal(screen.calls(), 1);
  t.mock.timers.tick(1);
  assert.equal(screen.calls(), 2);
});

test('다시 부른 조회가 곧바로 또 실패해도 이어서 다시 부른다', (t) => {
  const screen = failedScreen(t, { failsAtOnce: true });
  t.mock.timers.tick(5_000);
  screen.redraw();
  assert.equal(screen.calls(), 1);
  t.mock.timers.tick(12_000);
  assert.equal(screen.calls(), 2);
});

test('성공했거나 불러오는 중이면 다시 부르지 않는다', (t) => {
  const screen = failedScreen(t, { failed: false });
  t.mock.timers.tick(600_000);
  assert.equal(screen.calls(), 0);
  assert.equal(screen.retrying(), false);
  assert.deepEqual(Object.keys(screen.listeners), []);
});

test('숨은 탭에서는 부르지 않고, 화면에 돌아오거나 인터넷이 이어지면 바로 부른다', (t) => {
  const screen = failedScreen(t);
  globalThis.document.visibilityState = 'hidden';
  t.mock.timers.tick(600_000);
  screen.listeners.online();
  assert.equal(screen.calls(), 0);
  globalThis.document.visibilityState = 'visible';
  screen.listeners.visibilitychange();
  assert.equal(screen.calls(), 1);
  screen.failAgain();
  screen.listeners.online();
  assert.equal(screen.calls(), 2);
});

test('정한 횟수를 넘으면 멈추고 버튼만 남긴다', (t) => {
  const screen = failedScreen(t);
  for (let count = 0; count < screen.limit; count += 1) {
    t.mock.timers.tick(12_000);
    screen.failAgain();
  }
  assert.equal(screen.calls(), screen.limit);
  assert.equal(screen.retrying(), false);
  t.mock.timers.tick(600_000);
  assert.equal(screen.calls(), screen.limit);
});
