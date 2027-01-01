import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (name) => readFile(new URL(name, import.meta.url), 'utf8');

// 손글씨 글꼴의 규칙(조각 93개, 압축 약 15KB)은 화면을 그리기 전에 받는 CSS에 넣지 않는다.
// 손글씨 카드가 있는 회차에서만 카드가 그려진 뒤에 받는다.
test('손글씨 글꼴 규칙은 손글씨 카드가 그려질 때만 받는다', async () => {
  assert.doesNotMatch(await read('../app/globals.css'), /^@import[^;]*nanum/im);
  const note = await read('./HandwrittenNote.tsx');
  assert.match(
    note,
    /useEffect\(\(\) => \{\s*void import\('@fontsource\/nanum-pen-script\/400\.css'\)\.catch\(\(\) => \{\}\);\s*\}, \[\]\);/,
  );
  assert.doesNotMatch(note, /^import '@fontsource/m);
});
