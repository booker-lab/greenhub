import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// UI 교체 P6(ui-stack-migration-plan.md §6 P6): Mantine을 걷어낸 뒤의 CSS 연결 계약(판매자·기사 앱과 같다).
const read = (name) => readFile(new URL(`./${name}`, import.meta.url), 'utf8');
const css = await read('globals.css');
const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
const imports = [...css.matchAll(/^@import\s+"([^"]+)"([^;]*);/gm)].map((m) => ({
  path: m[1],
  rest: m[2].trim(),
}));
const paths = imports.map((i) => i.path);

/** `@layer base {` 블록들의 선택자(@media 안 포함). */
function baseSelectors() {
  const selectors = [];
  let from = 0;
  for (;;) {
    const start = rules.indexOf('@layer base {', from);
    if (start < 0) return selectors;
    const block = rules.slice(start, rules.indexOf('\n}\n', start));
    for (const m of block.matchAll(/^\s+([^{}@\n][^{}]*)\{/gm)) {
      selectors.push(...m[1].split(',').map((s) => s.trim()));
    }
    from = start + block.length;
  }
}

test('layer 순서를 맨 앞에 선언한다(Mantine layer 없음)', () => {
  const first = css.split('\n').find((line) => line.startsWith('@'));
  assert.equal(first, '@layer theme, base, components, utilities;');
});

test('Mantine CSS를 import하지 않는다', () => {
  assert.deepEqual(
    imports.filter((i) => i.path.startsWith('@mantine/')),
    [],
  );
  assert.doesNotMatch(css, /layer\(mantine\)/);
});

test('공용 styles/base.css는 base layer로 넣는다(layer 밖 토큰·body 규칙에 진다)', () => {
  assert.deepEqual(
    imports.find((i) => i.path === '@greenhub/ui/styles/base.css'),
    { path: '@greenhub/ui/styles/base.css', rest: 'layer(base)' },
  );
  assert.deepEqual(
    imports.find((i) => i.path === '@greenhub/ui/styles/tokens.css'),
    { path: '@greenhub/ui/styles/tokens.css', rest: '' },
  );
});

test('Tailwind는 preflight 없이 theme·utilities만 각 layer로 연결한다', () => {
  assert.ok(!paths.includes('tailwindcss'));
  assert.ok(!paths.includes('tailwindcss/preflight.css'));
  assert.ok(!paths.includes('@greenhub/ui/styles/globals.css'));
  assert.deepEqual(
    imports.find((i) => i.path === 'tailwindcss/theme.css'),
    { path: 'tailwindcss/theme.css', rest: 'layer(theme)' },
  );
  assert.deepEqual(
    imports.find((i) => i.path === 'tailwindcss/utilities.css'),
    { path: 'tailwindcss/utilities.css', rest: 'layer(utilities)' },
  );
  assert.ok(css.includes('@source "../../../../packages/ui/src";'));
});

test('소비자 앱은 다크 모드 토큰(dark.css)을 import하지 않는다(2026-11-03 사용자 결정)', () => {
  assert.equal(
    imports.find((i) => i.path === '@greenhub/ui/styles/dark.css'),
    undefined,
  );
  assert.doesNotMatch(css, /prefers-color-scheme/);
});

test('@import는 다른 규칙보다 앞에 있다(뒤에 오면 무효)', () => {
  const lastImport = css.lastIndexOf('\n@import ');
  const firstRule = css.search(/\n(@layer base|@font-face|:root|body)\b/);
  assert.ok(firstRule > 0);
  assert.ok(lastImport < firstRule);
});

test('Mantine이 깔던 기본 규칙을 base layer에 옮긴다', () => {
  const selectors = baseSelectors();
  for (const s of [':root', '*', 'input', 'button', 'textarea', 'select', 'body']) {
    assert.ok(selectors.includes(s), s);
  }
  const base = css.slice(css.indexOf('@layer base {'));
  // 소비자 앱은 밝은 모드 하나뿐이다(다크 모드 없음, 2026-11-03 결정).
  assert.match(base, /color-scheme:\s*light;/);
  assert.match(base, /box-sizing:\s*border-box;/);
  assert.match(base, /font:\s*inherit;/);
  assert.match(base, /font-family:\s*var\(--font-family\);/);
  assert.match(base, /font-size:\s*var\(--font-size-md\);/);
  assert.match(base, /line-height:\s*1\.55;/);
  // #000(Mantine 검정 글자). 소비자는 다크 모드가 없어 이 값만 쓴다.
  assert.match(base, /color:\s*var\(--ui-ink\);/);
});

test('preflight 대신 채우는 초기화(테두리·여백·모양)는 새 컴포넌트(data-slot)에만 걸린다', () => {
  const resetBlocks = [...rules.matchAll(/^\s+([^{}@\n][^{}]*)\{([^}]*)\}/gm)].filter((m) =>
    /border:\s*0 solid|padding:\s*0;|appearance:\s*none/.test(m[2]),
  );
  assert.ok(resetBlocks.length > 0);
  for (const m of resetBlocks) {
    for (const s of m[1].split(',').map((x) => x.trim())) assert.match(s, /\[data-slot\]/, s);
  }
});

test('layout·providers는 Mantine을 쓰지 않는다(CSS·ColorSchemeScript·MantineProvider)', async () => {
  for (const name of ['layout.tsx', 'providers.tsx', '../components/AppShell.tsx']) {
    const source = await read(name);
    assert.ok(!source.includes('@mantine/'), name);
    assert.ok(!source.includes('MantineProvider'), name);
    assert.ok(!source.includes('ColorSchemeScript'), name);
    assert.ok(!source.includes('mantineHtmlProps'), name);
  }
});

// 손님 화면 기준 색(ui-redesign-plan.md §3.1). 소비자 앱에서만 tokens.css 값을 덮는다.
test('소비자 토큰의 글자·면 짝은 대비 4.5:1 이상이고 새 글꼴은 바깥 서버에서 받지 않는다', () => {
  const start = rules.indexOf(':root {');
  const root = rules.slice(start, rules.indexOf('}', start));
  const token = (name) => {
    const match = root.match(new RegExp(`${name}: (#[0-9a-f]{6});`));
    assert.ok(match, name);
    return match[1];
  };
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5]
      .map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [high, low] = [luminance(token(a)), luminance(token(b))].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
  };
  const pairs = [
    ['--primary-foreground', '--primary'],
    ['--color-bg', '--color-primary'],
    ['--color-deadline-on', '--color-deadline'],
    ['--color-deadline-text', '--color-deadline-surface'],
    ['--color-text', '--secondary'],
    ['--color-handwriting', '--color-surface'],
    ['--color-bg', '--color-danger'],
    ['--color-primary-light', '--color-text'],
  ];
  for (const text of [
    '--color-text',
    '--color-text-secondary',
    '--color-primary',
    '--color-danger',
  ]) {
    for (const surface of ['--color-bg', '--color-surface', '--color-bar', '--color-apricot']) {
      pairs.push([text, surface]);
    }
  }
  for (const [text, surface] of pairs) {
    assert.ok(contrast(text, surface) >= 4.5, `${text} / ${surface}`);
  }
  assert.ok(paths.includes('@fontsource/gowun-batang/700.css'));
  assert.doesNotMatch(rules, /https?:\/\//);
});

// 한국어 줄바꿈(design-standard §3, 2026-12-02): 낱말 단위 + 짧은 끝 줄 방지 + 긴 낱말만 안에서 끊기.
// base layer의 body에 둬서 화면이 whitespace-nowrap·break-all 같은 유틸리티로 덮을 수 있다.
test('본문 글은 낱말 단위로 줄을 바꾸고 짧은 끝 줄을 피한다', () => {
  const start = rules.indexOf('@layer base {');
  const body = rules.slice(
    rules.indexOf('body {', start),
    rules.indexOf('}', rules.indexOf('body {', start)),
  );
  assert.match(body, /word-break: keep-all;/);
  assert.match(body, /overflow-wrap: break-word;/);
  assert.match(body, /text-wrap: pretty;/);
  // anywhere는 최소 폭을 한 글자로 줄여 좁은 줄의 금액이 중간에서 끊긴다.
  assert.doesNotMatch(rules, /overflow-wrap: anywhere/);
});

test('손님 화면의 모서리는 --corner(12px)·--corner-low(8px) 두 값에서만 바꾼다(2026-12-24 사용자 결정 Q51)', async () => {
  assert.match(css, /--corner: 12px;/);
  assert.match(css, /--corner-low: 8px;/);
  assert.match(css, /--radius: var\(--corner\);/);
  for (const name of ['--radius-sm', '--radius-tag']) {
    assert.ok(css.includes(`${name}: var(--corner-low);`), name);
  }
  // 공용 부품(packages/ui)이 쓰는 Tailwind 유틸리티도 같은 값을 따른다.
  for (const name of ['--radius-md', '--radius-lg', '--radius-xl']) {
    assert.ok(css.includes(`${name}: var(--corner);`), name);
  }
  // 화면에 값을 직접 적으면 한 곳에서 바꿀 수 없다. global-error는 globals.css 없이 그려져 예외다.
  const { readdir } = await import('node:fs/promises');
  const root = new URL('../', import.meta.url);
  for (const file of await readdir(root, { recursive: true })) {
    const path = file.replaceAll('\\', '/');
    if (!path.endsWith('.tsx') || path === 'app/global-error.tsx') continue;
    const source = await readFile(new URL(path.replaceAll('[', '%5B').replaceAll(']', '%5D'), root), 'utf8');
    assert.doesNotMatch(source, /rounded-(?:[a-z]+-)?\[(?:4|8|12)px\]|borderRadius: \d/, path);
  }
  // 손글씨 카드는 각진 종이 그대로다.
  const note = await readFile(new URL('components/HandwrittenNote.tsx', root), 'utf8');
  assert.doesNotMatch(note, /rounded|borderRadius/);
});

test('입력칸 글자는 layer 밖에서 16px이라 아이폰에서 눌러도 화면이 확대되지 않는다', () => {
  // 줄 맨 앞에서 시작하는 선택자만 layer 밖 규칙이다(layer 안은 들여쓴다). layer 안이면 부품의 text-sm이 이긴다.
  assert.match(
    rules,
    /^input\[data-slot\],\ntextarea\[data-slot\] \{\n {2}font-size: 16px;\n\}$/m,
  );
});

test('입력칸 테두리는 바탕과 흰 종이 위에서 모두 3:1 이상이고, 초점은 크기를 바꾸지 않고 2px로 보인다', () => {
  const color = (name) => css.match(new RegExp(`^ {2}${name}: (#[0-9a-f]{6});`, 'm'))[1];
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map((at) => {
      const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (const surface of ['--background', '--card']) {
    const ratio = (luminance(color(surface)) + 0.05) / (luminance(color('--input')) + 0.05);
    assert.ok(ratio >= 3, `${surface} ${ratio.toFixed(2)}`);
  }
  assert.match(
    rules,
    /^input\[data-slot="input"\]:focus,[\s\S]*?\{\n {2}box-shadow: inset 0 0 0 1px var\(--ring\);\n\}$/m,
  );
});
