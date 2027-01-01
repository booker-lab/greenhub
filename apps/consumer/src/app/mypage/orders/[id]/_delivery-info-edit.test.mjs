import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createRenderer } from '../../../../test-support/render.mjs';

const clientSource = await readFile(new URL('./_client.tsx', import.meta.url), 'utf8');
const source = await readFile(new URL('./_delivery-info-edit.tsx', import.meta.url), 'utf8');

test('주문 상세는 배송 정보 칸 안에서 회차 주문에만 배송지 변경을 그린다', () => {
  assert.match(clientSource, /import \{ DeliveryInfoEdit \} from '\.\/_delivery-info-edit';/);
  const start = clientSource.search(/\{detail\.isRoundOrder && \(\s*<DeliveryInfoEdit/);
  assert.notEqual(start, -1);
  const block = clientSource.slice(start, clientSource.indexOf('/>', start));
  // 최신 조회가 아니면 막도록 읽기 상태와 원본 응답, 다시 읽기를 넘긴다.
  assert.match(block, /order=\{order\}/);
  assert.match(block, /isStaleRead=\{isStaleRead\}/);
  assert.match(block, /refetch=\{refetch\}/);
  // 배송지 줄과 같은 칸(배송 방식·배송지·배송 예정일) 안에 있다.
  assert.ok(
    clientSource.lastIndexOf('배송지', start) > clientSource.lastIndexOf('배송 방식', start),
  );
});

test('배송지 변경 버튼은 서버가 허용하고 최신 조회일 때만 보인다', () => {
  assert.match(source, /const editable = readEditableDeliveryInfo\(order\);/);
  assert.match(
    source,
    /const canOpen = editable !== null && !isStaleRead && Boolean\(accessToken\);/,
  );
  assert.match(source, /\{form === null && canOpen && \([\s\S]*?\{DELIVERY_INFO_CHANGE_LABEL\}/);
  // 저장도 최신 조회가 아니면 막는다.
  assert.match(
    source,
    /if \(isStaleRead\) \{\s*setNotice\(\{ tone: 'error', text: ORDER_DETAIL_STALE_MESSAGE \}\);/,
  );
  assert.match(source, /disabled=\{busy \|\| isStaleRead\}/);
});

test('저장은 입력을 먼저 확인하고, API 응답을 확인한 뒤 주문을 다시 읽어 바뀐 것을 알린다', () => {
  const start = source.indexOf('async function handleSave');
  const handler = source.slice(start, source.indexOf('\n  return (\n', start));
  assert.ok(handler.length > 0);
  assert.ok(handler.indexOf('validateDeliveryInfoForm(form)') < handler.indexOf('fetch('));
  assert.match(handler, /\/orders\/\$\{orderId\}\/delivery-info/);
  assert.match(handler, /method: 'PATCH'/);
  assert.match(handler, /deliveryInfoChangeFailureMessage\(response\.status, body\)/);
  // 마감 거절은 최신 주문을 다시 읽어 버튼을 숨긴다.
  assert.match(handler, /response\.status === 409[\s\S]*?refetch\(\)/);
  assert.match(handler, /readDeliveryInfoChangeResponse\(body, \{ orderId, request \}\)/);
  assert.ok(handler.indexOf('await refetch()') < handler.indexOf('DELIVERY_INFO_CHANGED_MESSAGE'));
});

test('입력칸은 결제 화면과 같은 칸을 받고 오류를 입력칸에 잇는다', () => {
  for (const label of [
    '주소',
    '상세 주소',
    '우편번호',
    '배송 연락처 (받는 분 휴대폰)',
    '요청사항 (선택)',
  ]) {
    assert.match(source, new RegExp(`label="${label.replace(/[()]/g, '\\$&')}"`));
  }
  assert.match(source, /aria-invalid=\{errors\.address \? true : undefined\}/);
  assert.match(source, /aria-describedby=\{describedBy\}/);
  // 글자 크기는 15px(text-sm) 아래로 내리지 않는다.
  assert.doesNotMatch(source, /text-xs|fontSize: 1[0-4]\b/);
});

/** 배송지 변경을 실제 코드로 그리고, 초점이 간 곳을 순서대로 모은다. */
function mountEdit(respond) {
  const host = (name) => ({ [name]: name });
  const { load, mount } = createRenderer({
    '@greenhub/ui/components/field': { Field: 'div', FieldDescription: 'p', FieldLabel: 'label' },
    '@greenhub/ui/components/input': host('Input'),
    '@greenhub/ui/components/textarea': host('Textarea'),
    '@/components/Button': host('Button'),
    '@/components/LoadingButton': host('LoadingButton'),
  });
  const focused = [];
  const target = (name) => ({ focus: () => focused.push(name) });
  const edit = mount(load('./app/mypage/orders/[id]/_delivery-info-edit').DeliveryInfoEdit, {
    apiUrl: 'http://api.test',
    order: {
      canChangeDeliveryInfo: true,
      deliveryAddress: { address: '경기도 이천시 창전동 1', addressDetail: '', zipCode: '' },
      deliveryPhone: '010-1234-5678',
      requestNote: '',
    },
    orderId: 'o1',
    storeId: 's1',
    accessToken: 'token',
    isStaleRead: false,
    refetch: async () => {},
  });
  edit.start();
  const button = (text) =>
    edit.nodes().find((node) => /Button$/.test(node.type) && node.text === text);
  const input = (label) => {
    const nodes = edit.nodes();
    const { htmlFor } = nodes.find((node) => node.type === 'label' && node.text === label).props;
    return nodes.find((node) => node.props.id === htmlFor).props;
  };
  button('배송지 변경').props.ref.current = target('배송지 변경');
  return {
    ...edit,
    focused,
    button,
    input,
    open() {
      button('배송지 변경').props.onClick();
      const { ref } = edit.nodes().find((node) => node.type === 'form').props;
      ref.current = {
        querySelector: () =>
          target(edit.nodes().find((node) => node.props['aria-invalid']).props.id),
      };
      const guide = edit
        .nodes()
        .find((node) => node.type === 'p' && node.text.startsWith('주문 마감 전까지만'));
      assert.equal(guide.props.tabIndex, -1);
      guide.props.ref.current = target('안내 글');
    },
    async save() {
      const original = globalThis.fetch;
      globalThis.fetch = async () => respond();
      try {
        const node = edit.nodes().find((candidate) => candidate.type === 'form');
        node.props.onSubmit({ preventDefault: () => {} });
        for (let turn = 0; turn < 10; turn += 1) {
          edit.nodes();
          await new Promise((resolve) => setImmediate(resolve));
        }
        edit.nodes();
      } finally {
        globalThis.fetch = original;
      }
    },
  };
}

test('틀린 칸이 있으면 저장하지 않고 첫 틀린 칸으로 초점을 옮긴다', async () => {
  const edit = mountEdit(() => assert.fail('요청을 보내지 않는다'));
  assert.deepEqual(edit.focused, [], '처음 그릴 때는 초점을 옮기지 않는다');
  edit.open();
  edit.input('우편번호').onChange({ target: { value: '12' } });
  edit.input('배송 연락처 (받는 분 휴대폰)').onChange({ target: { value: '02-1' } });
  await edit.save();
  const zip = edit.input('우편번호');
  assert.equal(edit.focused.at(-1), zip.id);
  // 초점이 갈 때 오류 글이 칸에 이어져 있다.
  assert.match(zip['aria-describedby'], /error/);
  // 고치는 동안에는 초점을 건드리지 않는다.
  const before = edit.focused.length;
  zip.onChange({ target: { value: '17379' } });
  edit.nodes();
  assert.equal(edit.focused.length, before);
  await edit.save();
  assert.equal(edit.focused.at(-1), edit.input('배송 연락처 (받는 분 휴대폰)').id);
});

test('열면 자판이 뜨지 않게 안내 글로, 취소하거나 저장을 마치면 배송지 변경 버튼으로 초점이 돌아온다', async () => {
  const canceled = mountEdit(() => assert.fail('요청을 보내지 않는다'));
  canceled.open();
  canceled.button('취소').props.onClick();
  canceled.nodes();
  assert.equal(canceled.focused.at(-1), '배송지 변경');
  canceled.button('배송지 변경').props.onClick();
  canceled.nodes();
  assert.equal(canceled.focused.at(-1), '안내 글');

  const sent = {
    orderId: 'o1',
    deliveryAddress: { address: '경기도 이천시 창전동 1', addressDetail: '', zipCode: '' },
    deliveryPhone: '010-1234-5678',
    requestNote: '',
  };
  const saved = mountEdit(() => ({ ok: true, status: 200, json: async () => sent }));
  saved.open();
  await saved.save();
  assert.ok(saved.nodes().some((node) => node.text === '배송지를 바꿨어요.'));
  assert.equal(saved.focused.at(-1), '배송지 변경');
});

test('마감돼 거절되면 버튼이 곧 사라지므로 거절 안내로 초점을 옮긴다', () => {
  // 안내는 거절되면서 처음 생기므로 초점은 소스로 확인한다.
  assert.match(source, /nextFocus\.current = 'notice';\s*setForm\(null\);/);
  assert.match(source, /ref=\{noticeRef\}\s*tabIndex=\{-1\}/);
});
