import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// 브라우저에 저장하는 키와 개인정보처리방침 6절을 잇는 표(docs/specs/legal/consumer-legal-documents.md §7)를 코드와 맞춘다.
// 새 키를 저장하면 표와 방침에 함께 적어야 통과한다.

const sourceDirectory = join(dirname(fileURLToPath(import.meta.url)), '..');
const repositoryRoot = join(sourceDirectory, '..', '..', '..');

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name) ? [path] : [];
  });
}

const sources = sourceFiles(sourceDirectory).map((path) => ({
  path,
  source: readFileSync(path, 'utf8'),
}));

/** `setItem`에 넘긴 식이 가리키는 키(뒤에 식별자가 붙는 키는 앞부분). 읽지 못하면 null이다. */
function resolveKey(expression, source) {
  const literal = /^'([^']+)'$/.exec(expression);
  if (literal) return literal[1];
  const all = [source, ...sources.map((file) => file.source)];
  if (/^[A-Z][A-Z0-9_]*$/.test(expression)) {
    for (const text of all) {
      const value = new RegExp(`const ${expression} = '([^']+)'`).exec(text);
      if (value) return value[1];
    }
    return null;
  }
  const call = /^(\w+)\(/.exec(expression);
  if (!call) return null;
  for (const text of all) {
    const body = new RegExp(
      `function ${call[1]}\\([^)]*\\)[^{]*\\{\\s*return \`\\$\\{([A-Z][A-Z0-9_]*)\\}`,
    ).exec(text);
    if (body) return resolveKey(body[1], text);
  }
  return null;
}

function storedKeys() {
  const keys = new Set();
  for (const { path, source } of sources) {
    for (const [, expression] of source.matchAll(/\bsetItem\(\s*([^,]+?)\s*,/g)) {
      // 저장소 타입 선언(`setItem(key: string, …)`)은 저장이 아니다.
      if (expression === 'key: string') continue;
      const key = resolveKey(expression, source);
      assert.ok(key, `${path}: 저장 키를 읽지 못했다 — ${expression}`);
      keys.add(key);
    }
  }
  return [...keys].sort();
}

function documentedRows() {
  const document = readFileSync(
    join(repositoryRoot, 'docs', 'specs', 'legal', 'consumer-legal-documents.md'),
    'utf8',
  );
  return [
    ...document.matchAll(
      /^\| `([^`]+)` \| (localStorage|sessionStorage) \| [^|]+ \| ([^|]+) \|$/gm,
    ),
  ].map(([, key, storage, phrase]) => ({ key, storage, phrase: phrase.trim() }));
}

test('브라우저에 저장하는 키는 모두 방침 조항 표에 있고, 표에는 쓰지 않는 키가 없다', () => {
  assert.deepEqual(
    documentedRows()
      .map((row) => row.key)
      .sort(),
    storedKeys(),
  );
});

test('표의 방침 문구는 방침 6절의 같은 저장소 항목에 있다', () => {
  const policy = readFileSync(join(sourceDirectory, 'app', 'privacy', 'page.tsx'), 'utf8').replace(
    /\s+/g,
    ' ',
  );
  for (const { key, storage, phrase } of documentedRows()) {
    const item = new RegExp(`<li>[^<]*\\(${storage}\\): ([^<]*)</li>`).exec(policy);
    assert.ok(item, `${storage} 항목이 방침에 없다`);
    assert.ok(item[1].includes(phrase), `${key}: 방침에 "${phrase}"가 없다`);
  }
});

test('setItem을 거치지 않고 브라우저에 저장하지 않는다', () => {
  for (const { path, source } of sources) {
    assert.doesNotMatch(
      source,
      /document\.cookie\s*=|indexedDB\.open|caches\.open|(?:local|session)Storage(?:\[|\.(?!getItem|setItem|removeItem|key\b|length\b|clear\b)\w+\s*=)/,
      path,
    );
  }
});
