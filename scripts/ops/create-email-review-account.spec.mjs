import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  AUDIT_ACTION,
  allowedUntilMillis,
  buildUserDocument,
  DEFAULT_ALLOWED_DAYS,
  DEFAULT_NAME,
  EXTEND_AUDIT_ACTION,
  REVIEW_REASON,
  readInputs,
  run,
} from './create-email-review-account.mjs';

const EMAIL = 'Review.Fixture@Example.test';
const NORMALIZED = 'review.fixture@example.test';
const MASKED = 'r***@e***.test';
// bcrypt 해시 형식: $2b$<cost>$ + 53자(salt 22 + hash 31). 값 자체는 픽스처다.
const HASH_BODY = 'fixtureHashValueForSpecOnly'.padEnd(53, '0');
const HASH = `$2b$12$${HASH_BODY}`;
const KEY_PATH = '/fixture/sa.json';
const NOW = Date.UTC(2026, 9, 27, 6, 0, 0, 0);
const DAY = 86_400_000;
const identityKey = createHash('sha256').update(NORMALIZED, 'utf8').digest('hex');

class FakeTimestamp {
  constructor(millis) {
    this.millis = millis;
  }
  static fromMillis(millis) {
    return new FakeTimestamp(millis);
  }
  toMillis() {
    return this.millis;
  }
  toDate() {
    return new Date(this.millis);
  }
}

// 최소 Firestore 흉내: users 컬렉션의 email·허용 만료 질의, 문서 get/set, 트랜잭션 get/create/set/update.
function createFakeDb(seed = {}) {
  const docs = new Map(Object.entries(seed));
  const writes = [];
  const snapshot = (path) => ({
    exists: docs.has(path),
    id: path.split('/')[1],
    ref: docRef(path),
    data: () => docs.get(path),
  });
  const query = (field, op, value, max = Number.POSITIVE_INFINITY) => ({
    limit: (count) => query(field, op, value, count),
    get: async () => {
      const matches = {
        'email ==': (d) => d.email === value,
        'emailLoginAllowedUntil >': (d) =>
          d.emailLoginAllowedUntil instanceof FakeTimestamp &&
          d.emailLoginAllowedUntil.toMillis() > value.toMillis(),
      }[`${field} ${op}`];
      assert.ok(matches, `unexpected query: ${field} ${op}`);
      const hits = [...docs.entries()]
        .filter(([p, d]) => p.startsWith('users/') && matches(d))
        .slice(0, max)
        .map(([p]) => snapshot(p));
      return { empty: hits.length === 0, docs: hits };
    },
  });
  const docRef = (path) => ({
    path,
    get: async () => snapshot(path),
    set: async (data) => {
      writes.push(['set', path]);
      docs.set(path, data);
    },
  });
  const db = {
    doc: docRef,
    collection: (name) => ({
      where: (field, op, value) => {
        assert.equal(name, 'users');
        return query(field, op, value);
      },
    }),
    runTransaction: async (fn) =>
      fn({
        get: async (ref) => ref.get(),
        create: (ref, data) => {
          if (docs.has(ref.path)) throw new Error('already exists');
          writes.push(['create', ref.path]);
          docs.set(ref.path, data);
        },
        set: (ref, data) => {
          writes.push(['set', ref.path]);
          docs.set(ref.path, data);
        },
        update: (ref, data) => {
          writes.push(['update', ref.path]);
          docs.set(ref.path, { ...docs.get(ref.path), ...data });
        },
      }),
  };
  return { db, docs, writes };
}

function harness({ seed, env = {}, argv, project } = {}) {
  const fake = createFakeDb(seed);
  const lines = [];
  let connected = 0;
  const options = {
    argv: argv ?? [],
    env: {
      REVIEW_EMAIL: EMAIL,
      REVIEW_MODE: 'check',
      GOOGLE_APPLICATION_CREDENTIALS: KEY_PATH,
      ...env,
    },
    write: (line) => lines.push(line),
    loadFile: async (path) => {
      assert.equal(path, KEY_PATH);
      return JSON.stringify({ project_id: project ?? 'green-e4fe3', private_key: 'fixture' });
    },
    connect: async () => {
      connected += 1;
      return { db: fake.db, Timestamp: FakeTimestamp };
    },
    now: () => NOW,
  };
  return {
    fake,
    lines,
    connected: () => connected,
    run: () => run(options),
    output: () => lines.join('\n'),
  };
}

const usersOf = (h) => [...h.fake.docs.entries()].filter(([p]) => p.startsWith('users/'));
const auditsOf = (h) =>
  [...h.fake.docs.entries()].filter(([p]) => p.startsWith('auditLogs/')).map(([, d]) => d);

function assertPublicSafe(out, { uid } = {}) {
  assert.ok(!out.includes(EMAIL), 'email original must not appear');
  assert.ok(!out.includes(NORMALIZED), 'normalized email must not appear');
  assert.ok(!out.includes(HASH), 'password hash must not appear');
  assert.ok(!out.includes('uidPrefix'), 'uid prefix is detail only');
  if (uid) assert.ok(!out.includes(uid), 'uid must not appear');
}

// ── 입력 검증 ─────────────────────────────────────────────────────────────────

test('readInputs: 기본값은 check·30일·기본 이름이고 이메일은 소문자로 정규화한다', () => {
  const inputs = readInputs({ REVIEW_EMAIL: `  ${EMAIL} ` });
  assert.deepEqual(inputs, {
    email: NORMALIZED,
    mode: 'check',
    allowedDays: DEFAULT_ALLOWED_DAYS,
    name: DEFAULT_NAME,
    passwordHash: null,
  });
});

test('readInputs: create는 bcrypt 해시(cost 10 이상)를 요구하고 평문·약한 cost를 거부한다', () => {
  const base = { REVIEW_EMAIL: EMAIL, REVIEW_MODE: 'create' };
  assert.equal(readInputs({ ...base, REVIEW_PASSWORD_HASH: HASH }).passwordHash, HASH);
  for (const bad of [
    undefined,
    '',
    'plain-password-123',
    `$2b$04$${HASH_BODY}`,
    `$2b$12$${HASH_BODY.slice(1)}`,
    '$1$abc',
  ]) {
    assert.throws(() => readInputs({ ...base, REVIEW_PASSWORD_HASH: bad }), /bcrypt/);
  }
});

test('readInputs: 모드·이메일·허용 일수·이름의 잘못된 값을 거부한다', () => {
  assert.throws(() => readInputs({ REVIEW_EMAIL: EMAIL, REVIEW_MODE: 'lock' }), /REVIEW_MODE/);
  assert.throws(() => readInputs({ REVIEW_EMAIL: '', REVIEW_MODE: 'create' }), /REVIEW_EMAIL/);
  for (const mode of ['check', 'extend']) {
    assert.equal(readInputs({ REVIEW_EMAIL: ' ', REVIEW_MODE: mode }).email, null);
  }
  for (const email of ['nope', 'a@b', 'a b@example.test', `${'x'.repeat(250)}@example.test`]) {
    assert.throws(() => readInputs({ REVIEW_EMAIL: email }), /REVIEW_EMAIL/);
  }
  for (const days of ['0', '91', '1.5', 'abc', '-3']) {
    assert.throws(
      () => readInputs({ REVIEW_EMAIL: EMAIL, REVIEW_ALLOWED_DAYS: days }),
      /REVIEW_ALLOWED_DAYS/,
    );
  }
  assert.equal(readInputs({ REVIEW_EMAIL: EMAIL, REVIEW_ALLOWED_DAYS: '90' }).allowedDays, 90);
  for (const name of ['x'.repeat(21), 'bad\u0007name', 'https://evil.test', 'www.evil.test']) {
    assert.throws(() => readInputs({ REVIEW_EMAIL: EMAIL, REVIEW_NAME: name }), /REVIEW_NAME/);
  }
  assert.equal(
    readInputs({ REVIEW_EMAIL: EMAIL, REVIEW_NAME: ' 카카오페이 심사 ' }).name,
    '카카오페이 심사',
  );
});

// ── 문서 구성 ─────────────────────────────────────────────────────────────────

test('buildUserDocument: API 이메일 가입과 같은 필드에 심사 허용 표식을 더한다', () => {
  const doc = buildUserDocument({
    userId: 'uid-1',
    email: NORMALIZED,
    name: DEFAULT_NAME,
    passwordHash: HASH,
    allowedDays: 30,
    nowMillis: NOW,
    Timestamp: FakeTimestamp,
  });
  assert.deepEqual(Object.keys(doc).sort(), [
    'createdAt',
    'email',
    'emailLoginAllowedReason',
    'emailLoginAllowedUntil',
    'fcmToken',
    'id',
    'name',
    'passwordHash',
    'phone',
    'providers',
    'role',
    'savedAddresses',
    'storeId',
    'updatedAt',
  ]);
  assert.equal(doc.role, 'consumer');
  assert.equal(doc.storeId, null);
  assert.deepEqual(doc.providers, ['email']);
  assert.equal(doc.emailLoginAllowedReason, REVIEW_REASON);
  assert.equal(doc.createdAt.toMillis(), NOW);
  assert.equal(doc.emailLoginAllowedUntil.toMillis(), NOW + 30 * DAY);
  assert.equal(allowedUntilMillis(doc), NOW + 30 * DAY);
  assert.equal(allowedUntilMillis({}), null);
  assert.equal(allowedUntilMillis({ emailLoginAllowedUntil: 'tomorrow' }), null);
});

// ── 실행 ─────────────────────────────────────────────────────────────────────

test('check: 계정이 없으면 found 0을 내고 아무것도 쓰지 않는다', async () => {
  const h = harness();
  assert.equal(await h.run(), 0);
  assert.equal(h.connected(), 1);
  assert.match(h.output(), /mode: check\nfound: 0/);
  assert.deepEqual(h.fake.writes, []);
  assertPublicSafe(h.output());
});

test('check: 기존 계정의 role·정지·심사 허용 여부·만료 시각만 낸다(이메일·uid 없음)', async () => {
  const h = harness({
    seed: {
      'users/user-fixture-1': {
        id: 'user-fixture-1',
        email: NORMALIZED,
        role: 'consumer',
        suspended: false,
        emailLoginAllowedUntil: FakeTimestamp.fromMillis(NOW + DAY),
      },
    },
  });
  assert.equal(await h.run(), 0);
  const out = h.output();
  assert.match(
    out,
    /found: 1\nrole: consumer\nsuspended: no\nemailLoginAllowed: yes\nallowedUntil: 2026-10-28T06:00:00\.000Z/,
  );
  assertPublicSafe(out, { uid: 'user-fixture-1' });
  assert.deepEqual(h.fake.writes, []);
});

test('check --detail(로컬)은 마스킹 이메일과 uid 앞 8자를 더 낸다', async () => {
  const h = harness({
    argv: ['--detail'],
    seed: { 'users/user-fixture-1': { id: 'user-fixture-1', email: NORMALIZED, role: 'consumer' } },
  });
  assert.equal(await h.run(), 0);
  assert.ok(h.output().includes(`email: ${MASKED}`), 'masked email must appear in detail');
  assert.match(h.output(), /uidPrefix: user-fix/);
  assert.match(h.output(), /emailLoginAllowed: no\nallowedUntil: n\/a/);
});

test('--detail은 CI 환경에서 연결 전에 거부한다', async () => {
  const h = harness({ argv: ['--detail'], env: { GITHUB_ACTIONS: 'true' } });
  assert.equal(await h.run(), 1);
  assert.equal(h.connected(), 0);
  assert.match(h.output(), /--detail/);
});

test('create: users·emailIdentities를 한 트랜잭션으로 만들고 감사 기록을 남긴다', async () => {
  const h = harness({
    env: { REVIEW_MODE: 'create', REVIEW_PASSWORD_HASH: HASH, REVIEW_ALLOWED_DAYS: '14' },
  });
  assert.equal(await h.run(), 0);

  const users = usersOf(h);
  assert.equal(users.length, 1);
  const [path, user] = users[0];
  assert.equal(path, `users/${user.id}`);
  assert.equal(user.email, NORMALIZED);
  assert.equal(user.passwordHash, HASH);
  assert.equal(user.role, 'consumer');
  assert.equal(user.emailLoginAllowedUntil.toMillis(), NOW + 14 * DAY);

  const identity = h.fake.docs.get(`emailIdentities/${identityKey}`);
  assert.deepEqual(identity, { userId: user.id, email: NORMALIZED, createdAt: user.createdAt });

  const audits = auditsOf(h);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].action, AUDIT_ACTION);
  assert.equal(audits[0].userId, user.id);
  assert.deepEqual(audits[0].detail, {
    role: 'consumer',
    reason: REVIEW_REASON,
    allowedDays: 14,
    allowedUntil: NOW + 14 * DAY,
  });
  assert.ok(!JSON.stringify(audits[0]).includes(NORMALIZED), 'audit must not carry the email');

  assert.deepEqual(
    h.fake.writes.map(([op, p]) => `${op}:${p.split('/')[0]}`),
    ['create:emailIdentities', 'set:users', 'set:auditLogs'],
  );
  const out = h.output();
  assert.match(
    out,
    /mode: create\nfound: 0\nresult: created\nrole: consumer\nallowedDays: 14\nallowedUntil: 2026-11-10T06:00:00\.000Z/,
  );
  assertPublicSafe(out, { uid: user.id });
});

test('create: users.email로 이미 있으면 아무것도 바꾸지 않고 exit 1', async () => {
  const h = harness({
    env: { REVIEW_MODE: 'create', REVIEW_PASSWORD_HASH: HASH },
    seed: { 'users/user-fixture-1': { id: 'user-fixture-1', email: NORMALIZED, role: 'consumer' } },
  });
  assert.equal(await h.run(), 1);
  assert.match(h.output(), /found: 1[\s\S]*result: already-exists/);
  assert.deepEqual(h.fake.writes, []);
  assertPublicSafe(h.output(), { uid: 'user-fixture-1' });
});

test('create: emailIdentities로 연결된 계정이 있으면 그 계정으로 보고 만들지 않는다', async () => {
  const h = harness({
    env: { REVIEW_MODE: 'create', REVIEW_PASSWORD_HASH: HASH },
    seed: {
      [`emailIdentities/${identityKey}`]: { userId: 'user-fixture-2', email: NORMALIZED },
      'users/user-fixture-2': {
        id: 'user-fixture-2',
        email: 'Other.Case@Example.test',
        role: 'seller',
      },
    },
  });
  assert.equal(await h.run(), 1);
  assert.match(h.output(), /found: 1\nrole: seller[\s\S]*result: already-exists/);
  assert.deepEqual(h.fake.writes, []);
});

test('create: 연결 문서만 남아 있으면 막고 정리를 안내한다', async () => {
  const h = harness({
    env: { REVIEW_MODE: 'create', REVIEW_PASSWORD_HASH: HASH },
    seed: { [`emailIdentities/${identityKey}`]: { userId: 'ghost', email: NORMALIZED } },
  });
  assert.equal(await h.run(), 1);
  assert.match(h.output(), /found: identity-only\nresult: blocked/);
  assert.deepEqual(h.fake.writes, []);
});

test('create: 해시가 없으면 연결 전에 거부한다', async () => {
  const h = harness({ env: { REVIEW_MODE: 'create' } });
  assert.equal(await h.run(), 1);
  assert.equal(h.connected(), 0);
  assert.match(h.output(), /REVIEW_PASSWORD_HASH/);
});

test('운영이 아닌 프로젝트의 키는 연결 전에 거부한다', async () => {
  const h = harness({ project: 'greenhub-round-direct-e2e' });
  assert.equal(await h.run(), 1);
  assert.equal(h.connected(), 0);
  assert.match(h.output(), /운영\(green-e4fe3\)이 아니어서 거부/);
});

test('예상 밖 오류 메시지에 섞인 입력 이메일은 마스킹된다', async () => {
  const h = harness();
  h.fake.db.collection = () => {
    throw new Error(`boom at ${EMAIL}`);
  };
  assert.equal(await h.run(), 1);
  assert.ok(!h.output().includes(EMAIL));
  assert.match(h.output(), /실패: /);
});

// ── extend ───────────────────────────────────────────────────────────────────

const UID = 'user-fixture-1';
const reviewUser = (overrides = {}) => ({
  ...buildUserDocument({
    userId: UID,
    email: NORMALIZED,
    name: DEFAULT_NAME,
    passwordHash: HASH,
    allowedDays: 2,
    nowMillis: NOW,
    Timestamp: FakeTimestamp,
  }),
  createdAt: FakeTimestamp.fromMillis(NOW - 30 * DAY),
  updatedAt: FakeTimestamp.fromMillis(NOW - 30 * DAY),
  activeSessionIds: ['session-1'],
  ...overrides,
});
const extendHarness = (users, env = {}) =>
  harness({
    seed: Object.fromEntries(users.map((user) => [`users/${user.id}`, user])),
    env: { REVIEW_EMAIL: '', REVIEW_MODE: 'extend', REVIEW_ALLOWED_DAYS: '45', ...env },
  });

for (const [label, email] of [
  ['이메일 없이', ''],
  ['이메일로', EMAIL],
]) {
  test(`extend: ${label} 심사용 계정의 만료만 늘리고 다른 칸은 그대로 둔다`, async () => {
    const before = reviewUser();
    const member = { id: 'member-1', email: 'member@example.test', role: 'consumer' };
    const h = extendHarness([before, member], { REVIEW_EMAIL: email });
    assert.equal(await h.run(), 0);

    assert.deepEqual(h.fake.docs.get(`users/${UID}`), {
      ...before,
      emailLoginAllowedUntil: FakeTimestamp.fromMillis(NOW + 45 * DAY),
      updatedAt: FakeTimestamp.fromMillis(NOW),
    });
    assert.deepEqual(h.fake.docs.get('users/member-1'), member);
    assert.deepEqual(
      h.fake.writes.map(([op, p]) => `${op}:${p.split('/')[0]}`),
      ['update:users', 'create:auditLogs'],
    );
    const [audit] = auditsOf(h);
    assert.equal(audit.action, EXTEND_AUDIT_ACTION);
    assert.equal(audit.userId, UID);
    assert.deepEqual(audit.detail, {
      reason: REVIEW_REASON,
      allowedDays: 45,
      previousAllowedUntil: NOW + 2 * DAY,
      allowedUntil: NOW + 45 * DAY,
    });
    assert.ok(!JSON.stringify(audit).includes(NORMALIZED), 'audit must not carry the email');

    // 공개 로그에는 이 네 줄만 남는다.
    assert.deepEqual(h.lines, [
      'mode: extend',
      'result: extended',
      'previousAllowedUntil: 2026-10-29T06:00:00.000Z',
      'allowedUntil: 2026-12-11T06:00:00.000Z',
    ]);
  });
}

test('extend: 이미 만료된 심사용 계정은 이메일로 지정할 때만 늘린다', async () => {
  const expired = reviewUser({ emailLoginAllowedUntil: FakeTimestamp.fromMillis(NOW - 1) });
  const blank = extendHarness([expired]);
  assert.equal(await blank.run(), 1);
  assert.match(blank.output(), /rejected \(허용 기간이 남은 계정이 0개/);
  assert.deepEqual(blank.fake.writes, []);

  const named = extendHarness([expired], { REVIEW_EMAIL: EMAIL });
  assert.equal(await named.run(), 0);
  assert.equal(allowedUntilMillis(named.fake.docs.get(`users/${UID}`)), NOW + 45 * DAY);
});

test('extend: 남은 계정이 0개거나 2개면 아무것도 바꾸지 않는다', async () => {
  const second = reviewUser({ id: 'user-fixture-2', email: 'second@example.test' });
  for (const [users, count] of [
    [[], 0],
    [[reviewUser(), second], 2],
  ]) {
    const h = extendHarness(users);
    assert.equal(await h.run(), 1);
    assert.match(h.output(), new RegExp(`허용 기간이 남은 계정이 ${count}개`));
    assert.deepEqual(h.fake.writes, []);
    assertPublicSafe(h.output(), { uid: UID });
  }
});

for (const [label, overrides, reason] of [
  ['허용 만료 칸이 없는 일반 회원', { emailLoginAllowedUntil: undefined }, /심사용으로 만든/],
  ['심사용 사유가 없는 계정', { emailLoginAllowedReason: undefined }, /심사용으로 만든/],
  ['consumer가 아닌 계정', { role: 'seller' }, /consumer가 아닙니다/],
  ['정지된 계정', { suspended: true }, /정지된/],
  ['탈퇴한 계정', { withdrawnAt: FakeTimestamp.fromMillis(NOW - DAY) }, /탈퇴한/],
  [
    '새 만료가 지금 만료보다 이른 요청',
    { emailLoginAllowedUntil: FakeTimestamp.fromMillis(NOW + 45 * DAY + 1) },
    /줄이지 않습니다/,
  ],
]) {
  test(`extend: ${label}은 거절하고 아무것도 쓰지 않는다`, async () => {
    // 이메일로 지정한 경우와, 기간이 남아 이메일 없이 골라진 경우 모두 거절한다.
    for (const env of [{ REVIEW_EMAIL: EMAIL }, {}]) {
      const h = extendHarness([reviewUser(overrides)], env);
      assert.equal(await h.run(), 1);
      if (env.REVIEW_EMAIL) assert.match(h.output(), reason);
      assert.match(h.output(), /result: rejected/);
      assert.deepEqual(h.fake.writes, []);
      assertPublicSafe(h.output(), { uid: UID });
    }
  });
}

test('extend: 없는 이메일은 거절하고 계정을 만들지 않는다', async () => {
  const h = extendHarness([], { REVIEW_EMAIL: EMAIL });
  assert.equal(await h.run(), 1);
  assert.match(h.output(), /rejected \(계정이 없습니다\)/);
  assert.deepEqual(h.fake.writes, []);
  assertPublicSafe(h.output());
});

test('check: 이메일 없이 허용 기간이 남은 계정 수와 만료 시각만 낸다', async () => {
  const h = extendHarness(
    [
      reviewUser(),
      reviewUser({
        id: 'user-fixture-2',
        emailLoginAllowedUntil: FakeTimestamp.fromMillis(NOW + DAY),
      }),
      reviewUser({
        id: 'user-fixture-3',
        emailLoginAllowedUntil: FakeTimestamp.fromMillis(NOW - DAY),
      }),
    ],
    { REVIEW_MODE: 'check' },
  );
  assert.equal(await h.run(), 0);
  assert.deepEqual(h.lines, [
    'mode: check',
    'active: 2',
    'allowedUntil: 2026-10-28T06:00:00.000Z',
    'allowedUntil: 2026-10-29T06:00:00.000Z',
  ]);
  assert.deepEqual(h.fake.writes, []);
});

// ── workflow ─────────────────────────────────────────────────────────────────

test('workflow: extend를 고를 수 있고 실행 조건·가리기는 그대로다', () => {
  const source = readFileSync(
    new URL('../../.github/workflows/ops-create-email-review-account.yml', import.meta.url),
    'utf8',
  );
  assert.match(source, /options:\s+- check\s+- create\s+- extend\s+default: check/);
  assert.match(source, /environment:\s+name: production/);
  assert.match(
    source,
    /if: \$\{\{ github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main' && github\.actor == github\.repository_owner && github\.triggering_actor == github\.repository_owner \}\}/,
  );
  // 이메일은 있을 때만 가리고(빈 값 마스크 방지), 식 삽입(inputs.email)으로 로그에 드러내지 않는다.
  assert.match(source, /if \[\[ -n "\$email" \]\]; then\s+echo "::add-mask::\$email"/);
  assert.match(source, /echo "::add-mask::\$lower"/);
  assert.doesNotMatch(source, /\$\{\{ *inputs\.(email|password_hash)/);
});
