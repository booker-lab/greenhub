import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../../test-support/render.mjs';

const tag = (name) => (props) => ({ type: name, props, key: undefined });
const parts = new Proxy({ __esModule: true }, { get: (_target, name) => tag(String(name)) });

function openSheet({ personLimit, availability = null }) {
  const { load, mount } = createRenderer({
    '@greenhub/ui/components/button': { Button: tag('button') },
    '@greenhub/ui/components/close-button': { CloseIcon: () => null, closeButtonClassName: '' },
    '@greenhub/ui/components/dialog': parts,
    '@greenhub/ui/components/sheet': parts,
    '@greenhub/ui/lib/utils': { cn: () => '' },
  });
  const view = mount(load('@/components/benchmark/OptionSheet').default, {
    opened: true,
    onClose() {},
    groups: [{ id: 'pot', name: '화분', choices: [{ id: 'white', label: '흰 화분', priceDelta: 0 }] }],
    basePrice: 30000,
    initialQuantity: 1,
    intent: 'cart',
    onConfirm() {},
    availability,
    personLimit,
  });
  view.start();
  const more = () => view.update({}).find((node) => node.props['aria-label'] === '수량 늘리기');
  return {
    text: () => view.update({}).map((node) => node.text).join('\n'),
    /** 더 누를 수 없을 때까지 눌러 고를 수 있는 가장 큰 수량을 센다. */
    most() {
      let count = 1;
      while (!more().props.disabled && count < 200) {
        more().props.onClick();
        count += 1;
      }
      return count;
    },
  };
}

test('옵션 시트의 수량은 한 분당 살 수 있는 개수를 넘지 못하고 그 개수를 적는다', () => {
  const limited = openSheet({ personLimit: 3 });
  assert.match(limited.text(), /한 분당 3개까지/);
  assert.equal(limited.most(), 3);

  const unknown = openSheet({ personLimit: null });
  assert.doesNotMatch(unknown.text(), /한 분당/);
  assert.ok(unknown.most() > 3);
});
