import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SRC = path.dirname(fileURLToPath(import.meta.url));
const OWNER = 'app/board/_lib/in-place-navigation.tsx';

// 화면 이동 함수를 거치지 않아도 되는 자리와 까닭. 배송 목록이나 찍은 사진을 들고 있지 않은 화면만 둔다.
const FULL_NAVIGATION_EXCEPTIONS = {
  'app/not-found.tsx': '없는 주소를 연 문서라 잃을 배송 정보가 없다',
  'app/login/local-credential-form.tsx': '로컬 로그인 직후 세션을 새로 읽으려고 문서를 통째로 연다',
};

const sources = readdirSync(SRC, { recursive: true })
  .map((name) => name.split(path.sep).join('/'))
  .filter((name) => /\.tsx?$/.test(name) && !/\.test\./.test(name))
  .map((name) => [name, readFileSync(path.join(SRC, name), 'utf8')]);

test('서버 화면으로 가는 이동은 in-place-navigation의 함수만 쓴다', () => {
  assert.ok(sources.length > 50);
  const direct = sources
    .filter(
      ([name, source]) =>
        name !== OWNER &&
        (/from ['"]next\/link['"]/.test(source) ||
          /\buseRouter\b[^;]*from ['"]next\/navigation['"]/.test(source)),
    )
    .map(([name]) => name);
  assert.deepEqual(direct, []);
});

test('문서를 통째로 여는 앱 안 이동은 까닭을 적은 화면에만 있다', () => {
  const full = sources
    .filter(([, source]) =>
      /location\.(?:assign|replace)\(|location\.href\s*=[^=]|<(?:a|AppButton)\b[^>]*\shref=(?:["']\/|\{[`'"]\/)/.test(
        source,
      ),
    )
    .map(([name]) => name);
  assert.deepEqual(full.sort(), Object.keys(FULL_NAVIGATION_EXCEPTIONS).sort());
});

test('배송 목록의 위쪽 탭과 한 번에 시작한 뒤의 이동은 받아 둔 목록을 그대로 쓴다', () => {
  const board = sources.find(([name]) => name === 'app/board/_client.tsx')[1];
  assert.match(board, /onClick=\{\(\) => replaceInPlace\(`\/board\?tab=\$\{key\}`\)\}/);
  assert.match(board, /if \(summary\.started > 0\) replaceInPlace\('\/board\?tab=delivering'\);/);
});
