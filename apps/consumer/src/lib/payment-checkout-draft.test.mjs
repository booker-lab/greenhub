import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('./payment-checkout-draft.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: 'payment-checkout-draft.ts',
}).outputText;
const draftModule = { exports: {} };
new Function('module', 'exports', compiled)(draftModule, draftModule.exports);
const {
  CHECKOUT_DRAFT_STORAGE_KEY,
  checkoutDraftCartKey,
  clearCheckoutDraft,
  loadCheckoutDraft,
  loadDraftTagTexts,
  readCheckoutDraft,
  saveCheckoutDraft,
} = draftModule.exports;

const NOW = 1_800_000_000_000;
const HOUR = 60 * 60 * 1000;
const OWNER = 'user-a';

function createStorage() {
  const values = new Map();
  return {
    values,
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

const draft = {
  address: { address: '경기도 이천시 중리천로 1', addressDetail: '101호', zipCode: '17379' },
  deliveryPhone: '010-2222-3333',
  requestNote: '경비실에 맡겨 주세요',
  packageLabel: { enabled: true, text: '개업 축하' },
};

const items = [
  { roundId: 'round-1', roundItemId: 'round-item-2' },
  { roundId: 'round-1', roundItemId: 'round-item-1' },
];

test('장바구니 키는 회차와 회차 상품 목록으로 정하고 순서에 흔들리지 않는다', () => {
  assert.equal(checkoutDraftCartKey(items), 'round-1:round-item-1,round-item-2');
  assert.equal(checkoutDraftCartKey([...items].reverse()), checkoutDraftCartKey(items));
  assert.notEqual(checkoutDraftCartKey(items.slice(0, 1)), checkoutDraftCartKey(items));
});

test('저장한 입력값을 같은 장바구니로 다시 열면 그대로 복원한다', () => {
  const storage = createStorage();
  const cartKey = checkoutDraftCartKey(items);
  saveCheckoutDraft(storage, draft, cartKey, OWNER, NOW);

  assert.ok(storage.values.has(CHECKOUT_DRAFT_STORAGE_KEY));
  assert.deepEqual(loadCheckoutDraft(storage, cartKey, OWNER, NOW + HOUR), draft);
});

test('택 문구도 함께 남기고, 택이 없는 결제와 칸이 없던 옛 기록은 전과 같다', () => {
  const storage = createStorage();
  const cartKey = checkoutDraftCartKey(items);
  const stored = () => storage.getItem(CHECKOUT_DRAFT_STORAGE_KEY);
  const tagTexts = {
    sameForAll: true,
    shared: { main: '함께 쓰는 글', sub: '' },
    pots: { 'round-item-1': [{ main: '생일 축하해', sub: '' }, { main: '', sub: '늘 건강하세요 ❤' }] },
  };
  saveCheckoutDraft(storage, { ...draft, tagTexts }, cartKey, OWNER, NOW);
  assert.deepEqual(loadCheckoutDraft(storage, cartKey, OWNER, NOW), { ...draft, tagTexts });
  assert.equal(readCheckoutDraft(stored(), cartKey, 'user-b', NOW), null);

  saveCheckoutDraft(storage, { ...draft, tagTexts: undefined }, cartKey, OWNER, NOW);
  assert.equal(
    stored(),
    JSON.stringify({ version: 2, ownerId: OWNER, cartKey, savedAt: NOW, ...draft }),
  );
  assert.deepEqual(loadCheckoutDraft(storage, cartKey, OWNER, NOW), draft);
});

test('택 문구만 적었어도 남기고, 읽을 수 없는 택 문구는 그것만 버린다', () => {
  const cartKey = checkoutDraftCartKey(items);
  const empty = {
    address: { address: '', addressDetail: '', zipCode: '' },
    deliveryPhone: '',
    requestNote: '',
    packageLabel: { enabled: false, text: '' },
  };
  const written = (main) => ({ sameForAll: false, pots: { 'round-item-1': [{ main, sub: '' }] } });
  const storage = createStorage();
  saveCheckoutDraft(storage, { ...empty, tagTexts: written('축') }, cartKey, OWNER, NOW);
  assert.deepEqual(loadCheckoutDraft(storage, cartKey, OWNER, NOW).tagTexts, written('축'));
  saveCheckoutDraft(storage, { ...empty, tagTexts: written('') }, cartKey, OWNER, NOW);
  assert.equal(storage.values.has(CHECKOUT_DRAFT_STORAGE_KEY), false);

  for (const tagTexts of [
    'x',
    { sameForAll: 1, pots: {} },
    { sameForAll: false, pots: { a: 'x' } },
    { sameForAll: true, shared: { main: 1, sub: '' }, pots: {} },
    { sameForAll: false, pots: { a: [{ main: 1, sub: '' }] } },
    written('가'.repeat(1001)),
  ]) {
    const raw = JSON.stringify({ version: 2, ownerId: OWNER, cartKey, savedAt: NOW, ...draft, tagTexts });
    assert.deepEqual(readCheckoutDraft(raw, cartKey, OWNER, NOW), draft);
  }
});

test('택 문구만은 장바구니가 달라져도 같은 계정이고 2시간 안이면 읽는다', () => {
  const storage = createStorage();
  const cartKey = checkoutDraftCartKey(items);
  const tagTexts = { sameForAll: false, pots: { 'round-item-1': [{ main: '축', sub: '' }] } };
  const save = () => saveCheckoutDraft(storage, { ...draft, tagTexts }, cartKey, OWNER, NOW);
  save();
  assert.deepEqual(loadDraftTagTexts(storage, OWNER, NOW + 2 * HOUR), tagTexts);
  assert.equal(loadDraftTagTexts(storage, OWNER, NOW + 2 * HOUR + 1), null);
  assert.equal(loadDraftTagTexts(storage, 'user-b', NOW), null);
  assert.equal(loadDraftTagTexts(storage, '', NOW), null);
  assert.equal(loadDraftTagTexts(null, OWNER, NOW), null);
  // 배송지 등 나머지 입력값의 규칙은 그대로다.
  assert.equal(loadCheckoutDraft(storage, 'round-1:round-item-1', OWNER, NOW), null);
  assert.equal(loadDraftTagTexts(storage, OWNER, NOW), null);
  save();
  clearCheckoutDraft(storage);
  assert.equal(loadDraftTagTexts(storage, OWNER, NOW), null);
});

test('다른 장바구니·만료·미래 시각·손상 기록은 복원하지 않는다', () => {
  const storage = createStorage();
  const cartKey = checkoutDraftCartKey(items);
  saveCheckoutDraft(storage, draft, cartKey, OWNER, NOW);
  const raw = storage.getItem(CHECKOUT_DRAFT_STORAGE_KEY);

  assert.equal(readCheckoutDraft(raw, 'round-2:round-item-9', OWNER, NOW), null);
  assert.equal(readCheckoutDraft(raw, cartKey, OWNER, NOW + 2 * HOUR + 1), null);
  assert.equal(readCheckoutDraft(raw, cartKey, OWNER, NOW - 1), null);
  assert.equal(readCheckoutDraft('{', cartKey, OWNER, NOW), null);
  assert.equal(readCheckoutDraft(null, cartKey, OWNER, NOW), null);
  const stored = JSON.parse(raw);
  for (const broken of [
    { ...stored, version: 3 },
    { ...stored, ownerId: undefined },
    { ...stored, deliveryPhone: 1234 },
    { ...stored, address: { ...stored.address, zipCode: null } },
    { ...stored, packageLabel: { enabled: 'yes', text: '' } },
    { ...stored, requestNote: 'x'.repeat(1001) },
  ]) {
    assert.equal(readCheckoutDraft(JSON.stringify(broken), cartKey, OWNER, NOW), null);
  }
});

test('다른 계정의 기록은 복원하지 않고 그 자리에서 지운다', () => {
  const storage = createStorage();
  const cartKey = checkoutDraftCartKey(items);
  saveCheckoutDraft(storage, draft, cartKey, OWNER, NOW);
  const raw = storage.getItem(CHECKOUT_DRAFT_STORAGE_KEY);

  assert.equal(JSON.parse(raw).ownerId, OWNER);
  assert.equal(readCheckoutDraft(raw, cartKey, 'user-b', NOW), null);
  assert.equal(loadCheckoutDraft(storage, cartKey, 'user-b', NOW), null);
  assert.equal(storage.values.has(CHECKOUT_DRAFT_STORAGE_KEY), false);
  // 지운 뒤에는 원래 계정으로 돌아와도 남은 것이 없다.
  assert.equal(loadCheckoutDraft(storage, cartKey, OWNER, NOW), null);
});

test('계정을 모르면 저장·복원하지 않고 남은 기록도 건드리지 않는다', () => {
  const storage = createStorage();
  const cartKey = checkoutDraftCartKey(items);
  saveCheckoutDraft(storage, draft, cartKey, '', NOW);
  assert.equal(storage.values.has(CHECKOUT_DRAFT_STORAGE_KEY), false);

  saveCheckoutDraft(storage, draft, cartKey, OWNER, NOW);
  const raw = storage.getItem(CHECKOUT_DRAFT_STORAGE_KEY);
  assert.equal(readCheckoutDraft(raw, cartKey, '', NOW), null);
  assert.equal(loadCheckoutDraft(storage, cartKey, '', NOW), null);
  assert.equal(storage.getItem(CHECKOUT_DRAFT_STORAGE_KEY), raw);
});

test('계정을 남기기 전 형식(버전 1) 기록은 누구 것인지 몰라 복원하지 않는다', () => {
  const storage = createStorage();
  const cartKey = checkoutDraftCartKey(items);
  storage.setItem(
    CHECKOUT_DRAFT_STORAGE_KEY,
    JSON.stringify({ version: 1, cartKey, savedAt: NOW, ...draft }),
  );
  assert.equal(loadCheckoutDraft(storage, cartKey, OWNER, NOW), null);
  assert.equal(storage.values.has(CHECKOUT_DRAFT_STORAGE_KEY), false);
});

test('다른 장바구니의 기록은 이 체크아웃이 덮어쓸 자리라 읽을 때 지운다', () => {
  const storage = createStorage();
  saveCheckoutDraft(storage, draft, checkoutDraftCartKey(items), OWNER, NOW);
  assert.equal(loadCheckoutDraft(storage, 'round-2:round-item-9', OWNER, NOW), null);
  assert.equal(storage.values.has(CHECKOUT_DRAFT_STORAGE_KEY), false);
});

test('모두 빈 입력은 남기지 않고 이전 기록도 지운다', () => {
  const storage = createStorage();
  const cartKey = checkoutDraftCartKey(items);
  saveCheckoutDraft(storage, draft, cartKey, OWNER, NOW);
  saveCheckoutDraft(
    storage,
    {
      address: { address: '', addressDetail: '', zipCode: '' },
      deliveryPhone: '',
      requestNote: '',
      packageLabel: { enabled: false, text: '' },
    },
    cartKey,
    OWNER,
    NOW,
  );
  assert.equal(storage.values.has(CHECKOUT_DRAFT_STORAGE_KEY), false);
});

test('결제가 성공하면 저장값을 지운다', () => {
  const storage = createStorage();
  const cartKey = checkoutDraftCartKey(items);
  saveCheckoutDraft(storage, draft, cartKey, OWNER, NOW);
  clearCheckoutDraft(storage);
  assert.equal(loadCheckoutDraft(storage, cartKey, OWNER, NOW), null);
});

test('저장소가 없거나 막혀도 예외 없이 넘어간다', () => {
  const cartKey = checkoutDraftCartKey(items);
  const blocked = {
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('blocked');
    },
    removeItem() {
      throw new Error('blocked');
    },
  };
  assert.doesNotThrow(() => saveCheckoutDraft(blocked, draft, cartKey, OWNER, NOW));
  assert.equal(loadCheckoutDraft(blocked, cartKey, OWNER, NOW), null);
  assert.doesNotThrow(() => clearCheckoutDraft(blocked));
  assert.doesNotThrow(() => saveCheckoutDraft(null, draft, cartKey, OWNER, NOW));
  assert.equal(loadCheckoutDraft(null, cartKey, OWNER, NOW), null);
});

test('입력값은 탭 범위 저장소(sessionStorage)만 쓴다', () => {
  assert.match(source, /window\.sessionStorage/);
  assert.doesNotMatch(source, /localStorage/);
});
