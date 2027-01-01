import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../../test-support/render.mjs';

const tag = (name) => (props) => ({ type: name, props, key: undefined });
const parts = new Proxy({ __esModule: true }, { get: (_target, name) => tag(String(name)) });

const POT_GROUPS = [
  { id: 'pot', name: '화분', choices: [{ id: 'white', label: '흰 화분', priceDelta: 0 }] },
];

function openSheet({ personLimit = null, availability = null, groups = POT_GROUPS, onConfirm = () => {} }) {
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
    groups,
    basePrice: 30000,
    initialQuantity: 1,
    intent: 'cart',
    onConfirm,
    availability,
    personLimit,
  });
  view.start();
  const more = () => view.update({}).find((node) => node.props['aria-label'] === '수량 늘리기');
  return {
    press: (text) =>
      view
        .update({})
        .find((node) => node.type === 'button' && node.text.startsWith(text))
        .props.onClick(),
    nodes: () => view.update({}),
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

test('닫기 버튼은 위에 붙는 머리 안에 있어 내용을 내려도 제목과 함께 남는다', () => {
  const header = openSheet({})
    .nodes()
    .find((node) => node.type === 'SheetHeader');
  const labels = [header.props.children].flat().map((child) => child.props['aria-label']);
  assert.ok(labels.includes('닫기'));
});

test('문구 택을 고르면 그 아래에서만 문구를 어디서 적는지 알리고, 고른 것에 표시를 붙인다', () => {
  const confirmed = [];
  const sheet = openSheet({
    groups: [
      ...POT_GROUPS,
      {
        id: 'tag',
        name: '문구 택',
        choices: [
          { id: 'none', label: '택 없음', priceDelta: 0, asksTagText: 'false' },
          { id: 'tag', label: '문구 택 달기', priceDelta: 3000, asksTagText: true },
        ],
      },
    ],
    onConfirm: (selection) => confirmed.push(selection),
  });
  const note = '화분마다 문구를 새겨 달아요. 큰 줄 10자, 작은 줄 20자까지이고 문구는 결제 화면에서 적어요.';
  assert.ok(!sheet.text().includes(note));
  sheet.press('장바구니 담기');
  sheet.press('문구 택 달기');
  assert.equal(sheet.text().split('\n').filter((text) => text === note).length, 1);
  const choice = sheet.nodes().find((node) => node.text.startsWith('문구 택 달기'));
  const described = sheet.nodes().find((node) => node.props.id === choice.props['aria-describedby']);
  assert.equal(described.text, note);
  sheet.press('장바구니 담기');
  sheet.press('택 없음');
  assert.ok(!sheet.text().includes(note));
  assert.deepEqual(confirmed, [
    { choiceIds: ['white', 'none'], label: '화분: 흰 화분 · 문구 택: 택 없음', priceDelta: 0 },
    {
      choiceIds: ['white', 'tag'],
      label: '화분: 흰 화분 · 문구 택: 문구 택 달기',
      priceDelta: 3000,
      asksTagText: true,
    },
  ]);
});
