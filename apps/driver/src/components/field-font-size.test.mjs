import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// 아이폰은 글자가 16px보다 작은 입력칸을 누르면 화면을 확대한다(text-base 16px, text-sm 15px).
test('기사 앱 입력칸의 글자는 16px이다', () => {
  const source = readFileSync(new URL('./fields.tsx', import.meta.url), 'utf8');
  const textAndNumber = source.match(/^const FIELD_HEIGHT = '([^']+)';$/m)?.[1] ?? '';
  // 비밀번호 칸은 글자 크기를 감싼 상자에서 물려받는다.
  const password = source.match(/<div className="([^"]+)">\s*<input\s+type=\{reveal/)?.[1] ?? '';
  const textarea = source.match(/<textarea[\s\S]*?\/>/)?.[0] ?? '';

  assert.equal(source.match(/cn\(inputBase, FIELD_HEIGHT\b/g)?.length, 2);
  for (const classes of [textAndNumber, password, textarea]) {
    assert.match(classes, /\btext-base\b/);
    assert.doesNotMatch(classes, /\btext-(?:sm|xs)\b/);
  }
});
