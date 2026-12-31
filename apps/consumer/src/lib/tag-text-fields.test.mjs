import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceLoader } from '../test-support/load-source.mjs';

const {
  EMPTY_TAG_TEXT_INPUT,
  fitTagTextInput,
  setSameForAll,
  shownTagPots,
  tagPots,
  tagTextBlockers,
  tagTextPayload,
  writeTagLine,
} = createSourceLoader()('@/lib/tag-text-fields');

const line = (n, quantity, asksTagText = true) => ({
  roundItemId: `item-${n}`,
  name: ['', '빅립', '만천홍'][n],
  quantity,
  ...(asksTagText && { asksTagText }),
});
/** [화분 순서, 큰 줄, 작은 줄]을 차례로 적는다. */
const write = (items, texts, start = EMPTY_TAG_TEXT_INPUT) =>
  texts.reduce((input, [at, main, sub]) => {
    const pot = (current) => tagPots(items, current)[at];
    const next = writeTagLine(input, pot(input), 'main', main);
    return sub === undefined ? next : writeTagLine(next, pot(next), 'sub', sub);
  }, start);
const blockers = (items, input) => tagTextBlockers(shownTagPots(tagPots(items, input), input));

test('화분마다 한 묶음이고, 화분이 하나인 상품은 상품 이름만 쓴다', () => {
  const labels = (items) => tagPots(items, EMPTY_TAG_TEXT_INPUT).map((pot) => pot.label);
  assert.deepEqual(labels([line(1, 1)]), ['빅립']);
  assert.deepEqual(labels([line(1, 2), line(2, 1)]), ['빅립 1번째 화분', '빅립 2번째 화분', '만천홍']);
  assert.deepEqual(labels([line(1, 2, false), line(2, 1)]), ['만천홍']);
  assert.deepEqual(labels([line(1, 2, false)]), []);
});

test('주문에는 정리한 글을 회차 상품마다 화분 순서로 싣고, 택이 없으면 아무것도 싣지 않는다', () => {
  const items = [line(1, 2), line(2, 1, false)];
  const input = write(items, [[1, '축  개업 '], [0, ' 생일 축하해', '늘 건강하세요…']]);
  assert.deepEqual(tagTextPayload(items, input), {
    'item-1': [
      { main: '생일 축하해', sub: '늘 건강하세요...' },
      { main: '축 개업', sub: '' },
    ],
  });
  assert.deepEqual(tagTextPayload([line(1, 2, false)], input), {});
});

test('비었거나 길거나 새길 수 없는 글자가 있으면 주문하지 않고, 어느 화분인지 알린다', () => {
  const one = [line(1, 1)];
  assert.equal(tagTextPayload(one, EMPTY_TAG_TEXT_INPUT), null);
  assert.deepEqual(blockers(one, EMPTY_TAG_TEXT_INPUT), ['택 문구의 큰 줄을 적어 주세요.']);
  assert.deepEqual(blockers(one, write(one, [[0, '가'.repeat(10), '나'.repeat(20)]])), []);
  const long = write(one, [[0, '가'.repeat(11), '나'.repeat(21)]]);
  assert.equal(tagTextPayload(one, long), null);
  assert.deepEqual(blockers(one, long), [
    '택 문구의 큰 줄은 10자까지 쓸 수 있어요.',
    '택 문구의 작은 줄은 20자까지 쓸 수 있어요.',
  ]);
  // 자르지 않고 적은 그대로 둔다.
  assert.equal(tagPots(one, long)[0].text.main.length, 11);

  const many = [line(1, 3), line(2, 1)];
  assert.deepEqual(blockers(many, write(many, [[0, '사랑해❤']])), [
    '빅립 1번째 화분: 택에 새길 수 없는 글자가 있어요: ❤ 한글, 영어, 숫자와 기본 기호로 적어 주세요.',
    '빅립 2번째 화분 외 2개: 택 문구의 큰 줄을 적어 주세요.',
  ]);
});

test('같은 문구로 쓰면 첫 화분의 글이 모두에 실리고, 꺼도 화분마다 적은 글이 남는다', () => {
  const items = [line(1, 2), line(2, 1)];
  const own = write(items, [[0, '하나', '첫째'], [1, '둘']]);
  const same = setSameForAll(items, own, true);
  const [shown, ...rest] = shownTagPots(tagPots(items, same), same);
  assert.deepEqual([shown.label, shown.text.main, rest.length], ['화분 3개 모두', '하나', 0]);
  const text = { main: '하나', sub: '첫째' };
  assert.deepEqual(tagTextPayload(items, same), { 'item-1': [text, text], 'item-2': [text] });

  const back = setSameForAll(items, same, false);
  assert.deepEqual(
    tagPots(items, back).map((pot) => pot.text.main),
    ['하나', '둘', '하나'],
  );
  // 다시 켜 고친 글도, 끈 뒤 다른 화분에 적어 둔 글을 덮지 않는다.
  const edited = setSameForAll(items, write(items, [[0, '셋']], setSameForAll(items, back, true)), false);
  assert.equal(tagPots(items, edited)[1].text.main, '둘');
});

test('화분 수가 줄면 남은 화분의 글만 남고, 택을 빼면 글도 버린다', () => {
  const three = [line(1, 3)];
  const input = write(three, [[0, '하나'], [1, '둘'], [2, '셋']]);
  assert.deepEqual(
    fitTagTextInput([line(1, 2)], input).pots['item-1'].map((text) => text.main),
    ['하나', '둘'],
  );
  assert.deepEqual(fitTagTextInput([line(1, 3, false)], input).pots, {});
  const more = fitTagTextInput([line(1, 4)], input);
  assert.deepEqual(
    tagPots([line(1, 4)], more).map((pot) => pot.text.main),
    ['하나', '둘', '셋', ''],
  );
});
