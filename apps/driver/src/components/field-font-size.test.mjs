import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// 아이폰은 글자가 16px보다 작은 입력칸을 누르면 화면을 확대한다(text-base 16px, text-sm 15px).
test('기사 앱 입력칸의 글자는 16px이다', () => {
  const source = readFileSync(new URL('./fields.tsx', import.meta.url), 'utf8');
  const sizes = source.match(/const SIZE = \{[\s\S]*?\} as const;/)?.[0] ?? '';
  const sizeClasses = [...sizes.matchAll(/^ {2}\w+: '([^']+)'/gm)].map((match) => match[1]);
  const textarea = source.match(/<textarea[\s\S]*?\/>/)?.[0] ?? '';

  assert.equal(sizeClasses.length, 2);
  for (const classes of [...sizeClasses, textarea]) {
    assert.match(classes, /\btext-base\b/);
    assert.doesNotMatch(classes, /\btext-(?:sm|xs)\b/);
  }
});
